import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Ctx } from '../src/main/context';
import { Db } from '../src/main/db/database';
import { restoreBackup, writeBackup } from '../src/main/services/backup';
import * as calendar from '../src/main/services/calendar';
import * as freelance from '../src/main/services/freelance';
import * as master from '../src/main/services/master';
import * as notes from '../src/main/services/notes';
import * as projects from '../src/main/services/projects';
import * as records from '../src/main/services/records';
import type { ProjectInput } from '../src/shared/types';
import { TEST_TODAY, makeCtx, tmpDir } from './helpers';

let ctx: Ctx;
let year: string;
beforeEach(async () => {
  ctx = await makeCtx();
  year = master.listYears(ctx).find((y) => y.jobType === 'MAIN')!.id;
});

const input = (over: Partial<ProjectInput> = {}): ProjectInput => ({
  jobYearId: year,
  workCategory: 'PRE_SALES',
  receivedDate: null,
  dueDate: null,
  projectName: 'Dự án',
  clientId: null,
  salespersonId: null,
  note: '',
  priorityPoint: 3,
  ...over,
});

describe('Ghi chú "thêm vào Calendar"', () => {
  it('dự án chưa có Ngày bắt đầu: vẫn lưu ghi chú, chỉ thêm mục cập nhật (không tạo "Bắt đầu dự án")', () => {
    const p = projects.createProject(ctx, input({ projectName: 'Chưa có ngày' }));
    const note = notes.saveProjectNote(ctx, p.id, { noteDate: TEST_TODAY, html: '<div>Gọi khách</div>' }, { addToCalendar: true });
    expect(note?.html).toContain('Gọi khách');
    const evs = calendar.listCalendarEvents(ctx).filter((e) => e.projectId === p.id);
    expect(evs.some((e) => e.kind === 'PROJECT_START')).toBe(false);
    expect(evs.some((e) => e.kind === 'PROJECT_UPDATE')).toBe(true);
  });
  it('dự án có Ngày bắt đầu mà chưa có sự kiện bắt đầu thì vẫn được thêm', () => {
    const p = projects.createProject(ctx, input({ receivedDate: '2026-11-10' }));
    for (const e of calendar.listCalendarEvents(ctx).filter((e) => e.projectId === p.id)) calendar.deleteCalendarEvent(ctx, e.id);
    notes.saveProjectNote(ctx, p.id, { noteDate: TEST_TODAY, html: '<div>Khảo sát</div>' }, { addToCalendar: true });
    const start = calendar.listCalendarEvents(ctx).find((e) => e.projectId === p.id && e.kind === 'PROJECT_START');
    expect(start?.eventDate).toBe('2026-11-10');
  });
});

describe('Mapping cột đã lưu', () => {
  it('import bảng thiết bị không xóa mapping của Import hàng loạt trên cùng file', () => {
    ctx.db.run('INSERT INTO import_column_mappings VALUES (?,?,?,?)', ['sig', 'DS', 'B', 'bulk.projects.projectName']);
    ctx.db.run('INSERT INTO import_column_mappings VALUES (?,?,?,?)', ['sig', 'Equipment', 'C', 'item.col.brand']);
    const p = projects.createProject(ctx, input());
    projects.commitImport(ctx, p.id, {
      sourceFileName: 'a.xlsx',
      sourcePath: 'C:\\data\\a.xlsx',
      sheetNames: ['Equipment'],
      workbookSignature: 'sig',
      info: [],
      requirements: [],
      items: [{ model: 'M1', brand: 'B', description: 'D' }],
      mappings: [{ sheetName: 'Equipment', sourceColumn: 'A', targetField: 'item.col.model' }],
    });
    const fields = projects.savedMappings(ctx, 'sig').map((m) => m.targetField).sort();
    // Mapping cũ của import thiết bị được thay hết, mapping bulk giữ nguyên.
    expect(fields).toEqual(['bulk.projects.projectName', 'item.col.model']);
  });
});

describe('Restore lỗi giữa chừng', () => {
  it('backup từ bản app mới hơn: giữ nguyên dữ liệu, ảnh và file DB đang dùng', async () => {
    // Backup có schema mới hơn app → migrate() từ chối khi nạp.
    const other = await makeCtx();
    const otherYear = master.listYears(other).find((y) => y.jobType === 'MAIN')!.id;
    projects.createProject(other, input({ jobYearId: otherYear, projectName: 'Trong backup' }));
    other.db.exec('PRAGMA user_version = 999');
    const backupFile = path.join(tmpDir(), 'newer.zip');
    writeBackup(other, backupFile);

    projects.createProject(ctx, input({ projectName: 'Đang dùng' }));
    fs.mkdirSync(ctx.paths.imagesDir, { recursive: true });
    fs.mkdirSync(ctx.paths.thumbsDir, { recursive: true });
    fs.writeFileSync(path.join(ctx.paths.imagesDir, 'live.jpg'), 'img');
    fs.writeFileSync(path.join(ctx.paths.thumbsDir, 'live.jpg'), 'thumb');

    await expect(restoreBackup(ctx, backupFile)).rejects.toThrow();

    expect(projects.listProjects(ctx).map((p) => p.projectName)).toEqual(['Đang dùng']);
    expect(fs.readFileSync(path.join(ctx.paths.imagesDir, 'live.jpg'), 'utf8')).toBe('img');
    expect(fs.readFileSync(path.join(ctx.paths.thumbsDir, 'live.jpg'), 'utf8')).toBe('thumb');
    expect(fs.readdirSync(ctx.paths.dataDir).some((f) => f.startsWith('restore-'))).toBe(false);
    // DB vẫn ghi được và file trên đĩa là dữ liệu cũ.
    projects.createProject(ctx, input({ projectName: 'Sau restore lỗi' }));
    const reopened = await Db.open(ctx.paths.dbFile);
    expect(reopened.scalar<number>('SELECT COUNT(*) FROM projects')).toBe(2);
    reopened.close();
  });
});

describe('Đếm bài theo Hãng (Sidebar Experience / Kiến thức)', () => {
  it('listMaster trả về experienceCount và knowledgeCount riêng', () => {
    const brand = master.createMaster(ctx, 'brands', 'Hikvision');
    records.createExperience(ctx, {
      brandId: brand.id, experienceDate: TEST_TODAY, projectId: null, projectText: null, deviceModel: 'NVR', event: 'Lỗi NVR', webUrl: '', images: [],
    });
    const b = master.listMaster(ctx, 'brands').find((x) => x.id === brand.id)!;
    expect(b).toMatchObject({ experienceCount: 1, knowledgeCount: 0 });
  });
});

describe('Người đồng hành đang dùng', () => {
  it('không xóa được nhưng Deactivate được', () => {
    const c = master.createMaster(ctx, 'freelanceCompanions', 'Minh');
    const job = freelance.createFreelance(ctx, { projectName: 'Logo', hirerId: null, startDate: null, statusId: null });
    ctx.db.run('INSERT INTO freelance_job_companions (job_id, companion_id) VALUES (?,?)', [job.id, c.id]);
    expect(() => master.deleteMaster(ctx, 'freelanceCompanions', c.id, null)).toThrow(/Deactivate/);
    master.setMasterActive(ctx, 'freelanceCompanions', c.id, false);
    expect(master.listMaster(ctx, 'freelanceCompanions').find((x) => x.id === c.id)?.isActive).toBe(false);
  });
});
