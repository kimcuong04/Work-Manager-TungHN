import fs from 'node:fs';
import path from 'node:path';
import type { Api } from '../shared/api';
import { IMAGE_EXTENSIONS, LINK_FILE_EXTENSIONS, LINK_FILE_LABEL } from '../shared/types';
import { fileExtension } from '../shared/validation';
import { formatDateTime } from '../shared/dates';
import { resolveWebLink } from '../shared/webLink';
import { AppError, type Ctx } from './context';
import { assertMovable, copyDataTo, dirSize, hasPpmData, readLocation, resolveTarget, samePath, setAsideExisting, trashOldData, writeLocation } from './dataLocation';
import { checkFile, readWorkbook, writeXlsx } from './integration/files';
import { imagePath, importImageBuffer, importImages, storageUsage } from './integration/images';
import { inspectBackup, restoreBackup, writeBackup } from './services/backup';
import { bulkImport } from './services/bulkImport';
import * as calendar from './services/calendar';
import * as equipment from './services/equipment';
import * as freelance from './services/freelance';
import * as events from './services/events';
import { GOOGLE_ENDPOINTS, GoogleCalendarClient, type GoogleEndpoints } from './services/google';
import * as master from './services/master';
import * as notes from './services/notes';
import * as passwords from './services/passwords';
import * as projects from './services/projects';
import * as records from './services/records';
import { globalSearch } from './services/search';
import { LAST_IMPORT_DIR, getSettings, readSettingValue, updateSettings, writeSettingValue } from './services/settings';
import * as todos from './services/todos';
import type { Updater } from './updater';

export interface FileFilter {
  name: string;
  extensions: string[];
}

/** Các thao tác phụ thuộc hệ điều hành (dialog, shell) — tách riêng để service test được không cần Electron. */
export interface Desktop {
  /** `defaultPath`: thư mục mở sẵn trong hộp thoại. */
  pickFiles(opts: { title: string; filters: FileFilter[]; multi?: boolean; defaultPath?: string }): Promise<string[]>;
  /** Thư mục Downloads của người dùng. */
  downloadsDir(): string;
  saveFile(opts: { title: string; defaultName: string; filters: FileFilter[] }): Promise<string | null>;
  openPath(p: string): Promise<string>;
  showItemInFolder(p: string): void;
  openExternal(url: string): Promise<void>;
  /** Ảnh trong clipboard: dữ liệu PNG (ảnh chụp/ảnh copy) hoặc đường dẫn file ảnh copy từ Explorer. */
  readClipboardImage(): Promise<{ png?: Uint8Array; files?: string[] } | null>;
  writeClipboardImage(file: string): Promise<boolean>;
  pickDirectory(title: string): Promise<string | null>;
  /** Chuyển file/thư mục vào Thùng rác (khôi phục được). */
  trashItem(p: string): Promise<void>;
  /** Hỏi người dùng bằng hộp thoại hệ thống; trả về chỉ số nút được bấm. */
  ask(o: { title: string; message: string; detail?: string; buttons: string[]; cancelId: number }): Promise<number>;
  /** Khởi động lại app (sau khi đổi thư mục dữ liệu). */
  relaunch(): void;
  dataLocation: { configDir: string; defaultDir: string };
  /** Máy chủ Google (mặc định Google thật; e2e dùng máy chủ giả lập loopback). */
  googleEndpoints?: GoogleEndpoints;
  updater: Pick<Updater, 'getStatus' | 'check' | 'install'>;
}

export type Handlers = { [K in keyof Api]: (...args: Parameters<Api[K]>) => Awaited<ReturnType<Api[K]>> | ReturnType<Api[K]> };

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export function createHandlers(ctx: Ctx, desktop: Desktop): Handlers {
  // Renderer chỉ được đọc workbook/backup mà người dùng vừa chọn qua hộp thoại.
  const pickedWorkbooks = new Set<string>();
  const pickedBackups = new Set<string>();
  const pickedDirs = new Set<string>();
  const dirKey = (p: string) => path.resolve(p).toLowerCase();
  const google = new GoogleCalendarClient(ctx, {
    fetch: (...a) => globalThis.fetch(...a),
    openExternal: (url) => desktop.openExternal(url),
    endpoints: desktop.googleEndpoints ?? GOOGLE_ENDPOINTS,
  });

  /** Chỉ tạo/chuyển thư mục dự án vào nơi người dùng đã chọn qua hộp thoại (hoặc nơi lưu đã nhớ / nơi đang dùng). */
  const assertFolderParent = (parent: string | null | undefined, currentFolder?: string | null) => {
    if (!parent) return;
    const k = dirKey(parent);
    const saved = getSettings(ctx).projectRootDir;
    const allowed = pickedDirs.has(k) || (saved && dirKey(saved) === k) || (currentFolder && dirKey(path.dirname(currentFolder)) === k);
    if (!allowed) throw new AppError('Hãy chọn lại nơi lưu thư mục dự án.');
  };

  const DANGEROUS = new Set(['exe', 'bat', 'cmd', 'com', 'msi', 'ps1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'scr', 'lnk', 'reg', 'hta', 'cpl', 'pif']);

  const isDir = (p: string | null | undefined): p is string => {
    if (!p) return false;
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  };
  /**
   * Thư mục mở sẵn khi chọn file xlsx để import: thư mục của dự án / sự kiện (nếu có), không thì thư mục import gần
   * nhất, không thì Downloads.
   */
  const importStartDir = (owner: { kind?: string; id?: string } | null | undefined): string | undefined => {
    const id = owner?.id ? String(owner.id) : '';
    const ownerDir = id
      ? ctx.db.scalar<string | null>(owner?.kind === 'event' ? 'SELECT folder_path FROM temp_events WHERE id = ?' : 'SELECT folder_path FROM projects WHERE id = ?', [id])
      : null;
    let downloads: string | null = null;
    try {
      downloads = desktop.downloadsDir();
    } catch {
      downloads = null;
    }
    return [ownerDir, readSettingValue(ctx, LAST_IMPORT_DIR), downloads].find(isDir);
  };

  const assertLinkedFile = (p: string) => {
    const linked = ctx.db.scalar<number>('SELECT (SELECT COUNT(*) FROM project_files WHERE file_path = ?) + (SELECT COUNT(*) FROM temp_event_files WHERE file_path = ?)', [p, p]);
    if (!linked) throw new AppError('File này không được liên kết với dự án / sự kiện nào.');
  };

  return {
    getAppInfo: () => ({ version: ctx.appVersion, dataDir: ctx.paths.dataDir, encryption: ctx.platform.encryptionKind }),
    getSettings: () => getSettings(ctx),
    updateSettings: (patch) => {
      const { projectRootDir: _ignored, ...rest } = patch ?? {};
      return updateSettings(ctx, rest);
    },

    listMaster: (kind) => master.listMaster(ctx, kind),
    createMaster: (kind, name) => master.createMaster(ctx, kind, name),
    renameMaster: (kind, id, name) => master.renameMaster(ctx, kind, id, name),
    deleteMaster: (kind, id, strategy) => master.deleteMaster(ctx, kind, id, strategy),
    setMasterActive: (kind, id, active) => master.setMasterActive(ctx, kind, id, active),
    setMasterColor: (kind, id, color) => master.setMasterColor(ctx, kind, id, color ? String(color) : null),
    setSalespersonDepartment: (id, dept) => master.setSalespersonDepartment(ctx, id, dept),
    moveMaster: (kind, id, dir) => master.moveMaster(ctx, kind, id, dir),

    listYears: () => master.listYears(ctx),
    createYear: (jobType, label) => master.createYear(ctx, jobType, label),
    renameYear: (id, label) => master.renameYear(ctx, id, label),
    deleteYear: (id) => master.deleteYear(ctx, id),

    listProjects: () => projects.listProjects(ctx),
    createProject: (input, opts) => {
      assertFolderParent(input?.folderParent);
      // Thư mục có sẵn chỉ liên kết được khi người dùng vừa chọn nó qua hộp thoại.
      if (input?.folderLink && !pickedDirs.has(dirKey(input.folderLink))) throw new AppError('Hãy chọn lại thư mục có sẵn của dự án.');
      return projects.createProject(ctx, input, opts ?? {});
    },
    updateProject: (id, input, opts) => {
      assertFolderParent(input?.folderParent, projects.getProject(ctx, id).folderPath);
      return projects.updateProject(ctx, id, input, opts ?? {});
    },
    deleteProject: async (id, opts) => {
      const p = projects.getProject(ctx, id);
      if (opts?.deleteFolder && p.folderPath && fs.existsSync(p.folderPath)) {
        try {
          await desktop.trashItem(p.folderPath);
        } catch (e) {
          throw new AppError(`Không chuyển được thư mục vào Thùng rác (${(e as Error).message}). Dự án chưa bị xóa — đóng các file đang mở rồi thử lại.`);
        }
      }
      projects.deleteProject(ctx, id);
    },
    deleteProjects: async (ids, opts) => {
      if (!Array.isArray(ids) || ids.length > 20_000) throw new AppError('Danh sách dự án cần xóa không hợp lệ.');
      const ok: string[] = [];
      const failed: string[] = [];
      for (const id of new Set(ids.map(String))) {
        let p;
        try {
          p = projects.getProject(ctx, id);
        } catch {
          continue;
        }
        if (opts?.deleteFolder && p.folderPath && fs.existsSync(p.folderPath)) {
          try {
            await desktop.trashItem(p.folderPath);
          } catch (e) {
            failed.push(`${p.stt}. ${p.projectName} — không chuyển được thư mục vào Thùng rác (${(e as Error).message})`);
            continue;
          }
        }
        ok.push(id);
      }
      return { deleted: projects.deleteProjects(ctx, ok), failed };
    },
    setProjectFolderLink: (id, dir) => {
      if (dir && !pickedDirs.has(dirKey(dir))) throw new AppError('Hãy chọn lại thư mục có sẵn của dự án.');
      return projects.setProjectFolderLink(ctx, id, dir || null);
    },
    nextProjectStt: (jobYearId, category) => projects.nextProjectStt(ctx, String(jobYearId), category),
    pickFolder: async (title) => {
      const dir = await desktop.pickDirectory(title || 'Chọn thư mục');
      if (dir) pickedDirs.add(dirKey(dir));
      return dir;
    },
    openProjectFolder: async (id) => {
      const p = projects.getProject(ctx, id);
      if (!p.folderPath) throw new AppError('Dự án chưa có thư mục trên máy.');
      if (!fs.existsSync(p.folderPath)) throw new AppError('Không thấy thư mục dự án (có thể đã bị xóa/chuyển). Dùng "Đồng bộ thư mục" để tạo lại.');
      const err = await desktop.openPath(p.folderPath);
      if (err) throw new AppError(`Không mở được thư mục: ${err}`);
    },
    syncProjectFolder: (id, parent) => {
      assertFolderParent(parent, projects.getProject(ctx, id).folderPath);
      return projects.syncProjectFolder(ctx, id, parent ?? null);
    },
    setProjectCompleted: (id, completed) => projects.setProjectCompleted(ctx, id, completed),
    applyBoardChanges: (changes) => projects.applyBoardChanges(ctx, changes),
    moveProject: (id, jobYearId, category) => projects.moveProject(ctx, id, jobYearId, category),

    listProjectNotes: (id) => notes.listProjectNotes(ctx, id),
    saveProjectNote: (id, input, opts) => notes.saveProjectNote(ctx, id, input, opts ?? {}),
    deleteProjectNote: (id) => notes.deleteProjectNote(ctx, id),
    listProjectNotesInRange: (from, to) => notes.listProjectNotesInRange(ctx, String(from), String(to)),

    listFreelance: () => freelance.listFreelance(ctx),
    nextFreelanceStt: () => freelance.nextFreelanceStt(ctx),
    createFreelance: (input, opts) => freelance.createFreelance(ctx, input, opts ?? {}),
    updateFreelance: (id, input, opts) => freelance.updateFreelance(ctx, id, input, opts ?? {}),
    setFreelanceStatus: (id, statusId) => freelance.setFreelanceStatus(ctx, id, statusId),
    setFreelancePaymentStatus: (id, paymentStatusId) => freelance.setFreelancePaymentStatus(ctx, id, paymentStatusId),
    deleteFreelance: (id) => freelance.deleteFreelance(ctx, id),
    deleteFreelances: (ids) => {
      if (!Array.isArray(ids)) throw new AppError('Danh sách cần xóa không hợp lệ.');
      return freelance.deleteFreelances(ctx, ids.map(String));
    },
    listFreelanceNotes: (id) => notes.listFreelanceNotes(ctx, id),
    saveFreelanceNote: (id, input) => notes.saveFreelanceNote(ctx, id, input),
    deleteFreelanceNote: (id) => notes.deleteFreelanceNote(ctx, id),
    listCompanionPayments: (jobId) => freelance.listCompanionPayments(ctx, String(jobId)),
    addCompanionPayment: (jobId, companionId, input) => freelance.addCompanionPayment(ctx, String(jobId), String(companionId), input),
    updateCompanionPayment: (id, input) => freelance.updateCompanionPayment(ctx, String(id), input),
    deleteCompanionPayment: (id) => freelance.deleteCompanionPayment(ctx, String(id)),

    listEvents: () => events.listEvents(ctx),
    nextEventStt: () => events.nextEventStt(ctx),
    createEvent: (input, opts) => events.createEvent(ctx, input, { noteHtml: typeof opts?.noteHtml === 'string' ? opts.noteHtml : undefined }),
    updateEvent: (id, input) => events.updateEvent(ctx, String(id), input),
    deleteEvent: (id) => events.deleteEvent(ctx, String(id)),
    googleStatus: () => google.status(),
    googleSaveConfig: (clientId, clientSecret) => google.saveConfig(clientId, clientSecret),
    googleConnect: () => google.connect(),
    googleCancelConnect: () => google.cancelConnect(),
    googleDisconnect: () => google.disconnect(),
    googleListCalendars: () => google.listCalendars(),
    googleSync: (month, calendarIds) => google.syncMonth(month, calendarIds),
    setEventFiles: (id, files) => events.setEventFiles(ctx, String(id), files),
    setEventFolder: (id, folder) => events.setEventFolder(ctx, String(id), folder ? String(folder) : null),
    listEventNotes: (id) => notes.listEventNotes(ctx, String(id)),
    saveEventNote: (id, input) => notes.saveEventNote(ctx, String(id), input),
    deleteEventNote: (id) => notes.deleteEventNote(ctx, String(id)),
    listEventImports: (id) => events.listEventImports(ctx, String(id)),
    commitEventImport: (id, payload, replaceImportId) => events.commitEventImport(ctx, String(id), payload, replaceImportId ? String(replaceImportId) : null),
    removeEventImport: (id, importId) => events.removeEventImport(ctx, String(id), String(importId)),
    renameEventImport: (id, importId, name) => events.renameEventImport(ctx, String(id), String(importId), String(name ?? '')),
    reorderEventImports: (id, ids) => events.reorderEventImports(ctx, String(id), Array.isArray(ids) ? ids.map(String) : []),

    bulkImport: (spec) => bulkImport(ctx, spec),

    listPasswords: () => passwords.listPasswords(ctx),
    createPassword: (input) => passwords.createPassword(ctx, input),
    updatePassword: (id, input) => passwords.updatePassword(ctx, id, input),
    deletePassword: (id) => passwords.deletePassword(ctx, id),
    revealPassword: (id) => passwords.revealPassword(ctx, id),

    listOnlineTools: () => passwords.listOnlineTools(ctx),
    createOnlineTool: (input) => passwords.createOnlineTool(ctx, input),
    updateOnlineTool: (id, input) => passwords.updateOnlineTool(ctx, id, input),
    deleteOnlineTool: (id) => passwords.deleteOnlineTool(ctx, id),

    pickLinkFiles: async () => {
      const files = await desktop.pickFiles({
        title: 'Chọn file đính kèm (chọn được nhiều file)',
        filters: [{ name: 'Bản vẽ AutoCAD / Văn bản / Word / PDF / Excel (*.dwg, *.txt, *.docx, *.pdf, *.xlsx)', extensions: LINK_FILE_EXTENSIONS }],
        multi: true,
      });
      const bad = files.filter((f) => !LINK_FILE_EXTENSIONS.includes(fileExtension(f)));
      if (bad.length) throw new AppError(`Chỉ hỗ trợ file ${LINK_FILE_LABEL} — "${path.basename(bad[0])}" không được nhận.`);
      return files.map((f) => ({ path: f, name: path.basename(f), extension: fileExtension(f) }));
    },
    setProjectFiles: (id, files) => projects.setProjectFiles(ctx, String(id), files),
    pickLinkFile: async () => {
      const [file] = await desktop.pickFiles({
        title: 'Chọn file đính kèm',
        filters: [{ name: 'Bản vẽ AutoCAD / Văn bản / Word / PDF / Excel (*.dwg, *.txt, *.docx, *.pdf, *.xlsx)', extensions: LINK_FILE_EXTENSIONS }],
      });
      if (!file) return null;
      const ext = fileExtension(file);
      if (!LINK_FILE_EXTENSIONS.includes(ext)) throw new AppError(`Chỉ hỗ trợ file ${LINK_FILE_LABEL}.`);
      return { path: file, name: path.basename(file), extension: ext };
    },
    checkFile: (p) => checkFile(p),
    openFile: async (p) => {
      assertLinkedFile(p);
      const c = checkFile(p);
      if (!c.accessible) throw new AppError(`${c.message} Hãy chọn lại file.`);
      const err = await desktop.openPath(p);
      if (err)
        throw new AppError(
          `Không mở được file: ${err}. Kiểm tra đã cài và đặt ứng dụng mặc định cho đuôi .${fileExtension(p)} (ví dụ AutoCAD cho .dwg, Word cho .docx, Excel cho .xlsx).`,
        );
    },
    showFileInFolder: (p) => {
      assertLinkedFile(p);
      if (!checkFile(p).exists) throw new AppError('File không còn tồn tại.');
      desktop.showItemInFolder(p);
    },

    pickWorkbook: async (owner) => {
      const [file] = await desktop.pickFiles({
        title: 'Chọn workbook Excel',
        filters: [{ name: 'Excel Workbook (*.xlsx)', extensions: ['xlsx'] }],
        defaultPath: importStartDir(owner),
      });
      if (!file) return null;
      if (fileExtension(file) !== 'xlsx') throw new AppError('Chỉ hỗ trợ file Excel .xlsx (không hỗ trợ .xls, .csv).');
      writeSettingValue(ctx, LAST_IMPORT_DIR, path.dirname(file));
      pickedWorkbooks.add(file);
      return file;
    },
    readWorkbook: (p) => {
      if (!pickedWorkbooks.has(p)) throw new AppError('Hãy chọn lại workbook.');
      const s = getSettings(ctx);
      const data = readWorkbook(p, s.xlsxMaxMb, s.xlsxMaxRows);
      return { ...data, savedMappings: projects.savedMappings(ctx, data.signature) };
    },
    listProjectImports: (id) => projects.listProjectImports(ctx, String(id)),
    commitImport: (id, payload, replaceImportId) => projects.commitImport(ctx, String(id), payload, replaceImportId ? String(replaceImportId) : null),
    removeImport: (id, importId) => projects.removeImport(ctx, String(id), String(importId)),
    renameImport: (id, importId, name) => projects.renameImport(ctx, String(id), String(importId), String(name ?? '')),
    reorderImports: (id, ids) => projects.reorderImports(ctx, String(id), Array.isArray(ids) ? ids.map(String) : []),

    listWarranty: (yearId) => records.listWarranty(ctx, yearId),
    createWarranty: (input) => records.createWarranty(ctx, input),
    updateWarranty: (id, input) => records.updateWarranty(ctx, id, input),
    deleteWarranty: (id) => records.deleteWarranty(ctx, id),
    nextWarrantyStt: (jobYearId) => records.nextWarrantyStt(ctx, jobYearId),
    deleteWarranties: (ids) => {
      if (!Array.isArray(ids)) throw new AppError('Danh sách cần xóa không hợp lệ.');
      return records.deleteWarranties(ctx, ids.map(String));
    },
    revealWarrantyPassword: (id) => records.revealWarrantyPassword(ctx, id),

    listEquipment: () => equipment.listEquipment(ctx),
    nextEquipmentStt: () => equipment.nextEquipmentStt(ctx),
    createEquipment: (input) => equipment.createEquipment(ctx, input),
    updateEquipment: (id, input) => equipment.updateEquipment(ctx, id, input),
    deleteEquipment: (id) => equipment.deleteEquipment(ctx, id),
    deleteEquipments: (ids) => {
      if (!Array.isArray(ids)) throw new AppError('Danh sách cần xóa không hợp lệ.');
      return equipment.deleteEquipments(ctx, ids.map(String));
    },
    saveEquipmentLoan: (equipmentId, loanId, input) => equipment.saveEquipmentLoan(ctx, String(equipmentId), loanId ? String(loanId) : null, input),
    deleteEquipmentLoan: (loanId) => equipment.deleteEquipmentLoan(ctx, String(loanId)),

    listTodos: (date) => todos.listTodos(ctx, String(date)),
    listTodosRange: (from, to) => todos.listTodosRange(ctx, String(from), String(to)),
    addTodoTask: (date, title) => todos.addTodoTask(ctx, String(date), String(title ?? '')),
    renameTodoTask: (id, title) => todos.renameTodoTask(ctx, String(id), String(title ?? '')),
    addTodos: (date, targets) => todos.addTodos(ctx, String(date), targets),
    setTodoDone: (id, done) => todos.setTodoDone(ctx, String(id), !!done),
    reorderTodos: (date, ids) => todos.reorderTodos(ctx, String(date), ids),
    moveTodo: (id, date, index) => todos.moveTodo(ctx, String(id), String(date ?? ''), Number(index)),
    deleteTodo: (id) => todos.deleteTodo(ctx, String(id)),

    pickImages: async () => {
      const files = await desktop.pickFiles({
        title: 'Chọn ảnh',
        multi: true,
        filters: [{ name: 'Ảnh (*.jpg, *.jpeg, *.png, *.webp)', extensions: IMAGE_EXTENSIONS }],
      });
      return files.length ? importImages(ctx, files) : [];
    },
    pasteImages: async () => {
      const clip = await desktop.readClipboardImage();
      const files = (clip?.files ?? []).filter((f) => IMAGE_EXTENSIONS.includes(fileExtension(f)));
      if (files.length) return importImages(ctx, files);
      if (clip?.png?.length) return [importImageBuffer(ctx, clip.png, `Ảnh dán ${stamp()}.png`)];
      throw new AppError('Clipboard không có ảnh. Hãy chụp màn hình (Win+Shift+S) hoặc copy một ảnh rồi dán lại.');
    },
    importDroppedImages: (paths) => {
      if (!Array.isArray(paths)) throw new AppError('Dữ liệu không hợp lệ.');
      const files = paths
        .filter((f): f is string => typeof f === 'string' && path.isAbsolute(f))
        .filter((f) => IMAGE_EXTENSIONS.includes(fileExtension(f)) && fs.existsSync(f) && fs.statSync(f).isFile())
        .slice(0, 50);
      if (!files.length) throw new AppError('Chỉ kéo thả được file ảnh JPG/JPEG/PNG/WEBP.');
      return importImages(ctx, files);
    },
    copyImageToClipboard: async (key) => {
      if (!(await desktop.writeClipboardImage(imagePath(ctx, key)))) throw new AppError('Không sao chép được ảnh này vào clipboard.');
    },

    listExperience: (brandId) => records.listExperience(ctx, brandId),
    createExperience: (input) => records.createExperience(ctx, input),
    updateExperience: (id, input) => records.updateExperience(ctx, id, input),
    deleteExperience: (id) => records.deleteExperience(ctx, id),
    openExternalUrl: async (text) => {
      const url = resolveWebLink(String(text ?? ''));
      if (!url) throw new AppError('Link trống.');
      await desktop.openExternal(url);
    },
    pickLocalLink: async (kind) => {
      if (kind === 'folder') return desktop.pickDirectory('Chọn thư mục liên kết');
      const [file] = await desktop.pickFiles({ title: 'Chọn file liên kết', filters: [{ name: 'Tất cả file', extensions: ['*'] }] });
      return file ?? null;
    },
    openLocalLink: async (p) => {
      const linked = ctx.db.scalar<number>(
        'SELECT (SELECT COUNT(*) FROM experience_records WHERE local_path = ?) + (SELECT COUNT(*) FROM knowledge_records WHERE local_path = ?) + (SELECT COUNT(*) FROM temp_events WHERE folder_path = ?)',
        [p, p, p],
      );
      if (!linked) throw new AppError('Đường dẫn này không được liên kết với mục nào.');
      if (!fs.existsSync(p)) throw new AppError('File/thư mục không còn tồn tại hoặc đã bị di chuyển — hãy chọn lại.');
      // File chạy được (.exe, .bat…) chỉ mở thư mục chứa nó, không tự chạy.
      if (fs.statSync(p).isFile() && DANGEROUS.has(fileExtension(p))) return desktop.showItemInFolder(p);
      const err = await desktop.openPath(p);
      if (err) throw new AppError(`Không mở được: ${err}`);
    },

    globalSearch: (q) => globalSearch(ctx, q),
    exportXlsx: async (spec) => {
      const name = String(spec?.defaultName || 'Xuat').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim() || 'Xuat';
      const target = await desktop.saveFile({
        title: 'Xuất file Excel',
        defaultName: name.toLowerCase().endsWith('.xlsx') ? name : `${name}.xlsx`,
        filters: [{ name: 'Excel Workbook (*.xlsx)', extensions: ['xlsx'] }],
      });
      return target ? writeXlsx(target, spec.sheetName, spec.rows, spec.dateColumns, spec.wrapColumns) : null;
    },

    listKnowledge: (scope) => records.listKnowledge(ctx, scope && 'brandId' in scope ? scope.brandId ?? null : undefined),
    createKnowledge: (input) => records.createKnowledge(ctx, input),
    updateKnowledge: (id, input) => records.updateKnowledge(ctx, id, input),
    deleteKnowledge: (id) => records.deleteKnowledge(ctx, id),
    addKnowledgeBrand: (name) => records.addKnowledgeBrand(ctx, String(name ?? '')),
    removeKnowledgeBrand: (brandId, deleteRecords) => records.removeKnowledgeBrand(ctx, String(brandId), !!deleteRecords),
    listPlaces: () => records.listPlaces(ctx),
    createPlace: (input) => records.createPlace(ctx, input),
    updatePlace: (id, input) => records.updatePlace(ctx, String(id), input),
    deletePlace: (id) => records.deletePlace(ctx, String(id)),

    listCalendarFeed: (q) => calendar.listCalendarFeed(ctx, q ?? {}),
    listCalendarEvents: (q) => calendar.listCalendarEvents(ctx, q ?? {}),
    createCalendarEvent: (input) => calendar.createCalendarEvent(ctx, input),
    updateCalendarEvent: (id, input) => calendar.updateCalendarEvent(ctx, id, input),
    moveCalendarEvent: (id, date) => calendar.moveCalendarEvent(ctx, id, date),
    deleteCalendarEvent: (id) => calendar.deleteCalendarEvent(ctx, id),

    getStorageUsage: () => storageUsage(ctx, getSettings(ctx).imageQuotaMb),
    exportBackup: async () => {
      const target = await desktop.saveFile({
        title: 'Lưu file backup',
        defaultName: `PPM-backup-${stamp()}.zip`,
        filters: [{ name: 'PPM Backup (*.zip)', extensions: ['zip'] }],
      });
      return target ? writeBackup(ctx, target) : null;
    },
    pickBackup: async () => {
      const [file] = await desktop.pickFiles({ title: 'Chọn file backup', filters: [{ name: 'PPM Backup (*.zip)', extensions: ['zip'] }] });
      if (!file) return null;
      const info = inspectBackup(file);
      pickedBackups.add(file);
      return info;
    },
    restoreBackup: async (p) => {
      if (!pickedBackups.has(p)) throw new AppError('Hãy chọn lại file backup.');
      await restoreBackup(ctx, p);
    },
    openDataFolder: async () => {
      await desktop.openPath(ctx.paths.dataDir);
    },

    getDataLocation: () => {
      const { configDir, defaultDir } = desktop.dataLocation;
      const prev = readLocation(configDir)?.previousDataDir ?? null;
      return {
        dataDir: ctx.paths.dataDir,
        defaultDir,
        isDefault: samePath(ctx.paths.dataDir, defaultDir),
        previousDir: prev && !samePath(prev, ctx.paths.dataDir) && hasPpmData(prev) ? prev : null,
        sizeBytes: dirSize(ctx.paths.dataDir),
      };
    },
    changeDataDir: async (to) => {
      const { configDir, defaultDir } = desktop.dataLocation;
      const current = ctx.paths.dataDir;
      let target: string;
      if (to === 'default') target = defaultDir;
      else {
        const picked = await desktop.pickDirectory('Chọn thư mục mới để lưu dữ liệu (ví dụ trên ổ D:)');
        if (!picked) return null;
        target = resolveTarget(picked);
      }
      assertMovable(current, target);
      let useExisting = false;
      if (hasPpmData(target)) {
        const modified = fs.statSync(path.join(target, 'ppm.sqlite')).mtime.toISOString();
        const choice = await desktop.ask({
          title: 'Thư mục đã có dữ liệu',
          message: 'Thư mục này đã có dữ liệu Personal Project Manager',
          detail:
            `${target}\nSửa lần cuối: ${formatDateTime(modified)}\n\n` +
            '• Dùng dữ liệu có sẵn: mở dữ liệu ở thư mục đó, không chép dữ liệu hiện tại sang.\n' +
            '• Thay bằng dữ liệu hiện tại: dữ liệu cũ ở đó được chuyển vào thư mục con "PPM cu …" (không bị xóa), rồi chép dữ liệu hiện tại sang.',
          buttons: ['Dùng dữ liệu có sẵn', 'Thay bằng dữ liệu hiện tại', 'Hủy'],
          cancelId: 2,
        });
        if (choice === 2) return null;
        if (choice === 0) useExisting = true;
        else setAsideExisting(target);
      }
      if (!useExisting) await copyDataTo(ctx.db, current, target);
      writeLocation(configDir, { dataDir: target, previousDataDir: current });
      // Trả kết quả về giao diện trước rồi mới khởi động lại để mở dữ liệu ở vị trí mới.
      setTimeout(() => desktop.relaunch(), 600);
      return { dataDir: target };
    },
    openPreviousDataFolder: async () => {
      const prev = readLocation(desktop.dataLocation.configDir)?.previousDataDir;
      if (!prev || !fs.existsSync(prev)) throw new AppError('Không còn dữ liệu ở vị trí cũ.');
      await desktop.openPath(prev);
    },
    trashPreviousData: async () => {
      const { configDir } = desktop.dataLocation;
      const loc = readLocation(configDir);
      const prev = loc?.previousDataDir;
      if (!loc || !prev || samePath(prev, ctx.paths.dataDir)) throw new AppError('Không còn dữ liệu ở vị trí cũ.');
      await trashOldData(prev, (p) => desktop.trashItem(p));
      writeLocation(configDir, { dataDir: loc.dataDir, previousDataDir: null });
    },

    getUpdateStatus: () => desktop.updater.getStatus(),
    checkForUpdates: () => desktop.updater.check(),
    installUpdate: () => desktop.updater.install(),
  };
}
