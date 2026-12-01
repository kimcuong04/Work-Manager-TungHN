export type JobType = 'MAIN' | 'FREELANCE';
export type ProjectCategory = 'PRE_SALES' | 'POST_SALES';
export type WorkCategory = ProjectCategory | 'WARRANTY';
export type DeadlineStatus = 'URGENT' | 'ATTENTION' | 'NEW' | 'COMPLETED';
export type ActiveStatus = Exclude<DeadlineStatus, 'COMPLETED'>;
export type Theme = 'light' | 'dark';
export type MasterKind =
  | 'clients'
  | 'brands'
  | 'salespersons'
  | 'siPartners'
  | 'departments'
  | 'freelanceStatuses'
  | 'freelanceHirers'
  | 'freelancePaymentStatuses'
  | 'equipmentCategories'
  | 'warrantyProjects'
  | 'freelanceCompanions';
export const MASTER_KINDS: MasterKind[] = [
  'clients',
  'siPartners',
  'brands',
  'salespersons',
  'departments',
  'freelanceStatuses',
  'freelanceHirers',
  'freelancePaymentStatuses',
  'equipmentCategories',
  'warrantyProjects',
  'freelanceCompanions',
];
/** Danh mục theo phân loại trong Settings › Master Data: Job Freelance quản lý riêng, không dùng chung với Job Chính. */
export type MasterGroup = 'MAIN' | 'FREELANCE' | 'EQUIPMENT';
export const MASTER_GROUP: Record<MasterKind, MasterGroup> = {
  clients: 'MAIN',
  siPartners: 'MAIN',
  brands: 'MAIN',
  salespersons: 'MAIN',
  departments: 'MAIN',
  freelanceStatuses: 'FREELANCE',
  freelanceHirers: 'FREELANCE',
  freelancePaymentStatuses: 'FREELANCE',
  equipmentCategories: 'EQUIPMENT',
  warrantyProjects: 'MAIN',
  freelanceCompanions: 'FREELANCE',
};
/** Danh mục sắp xếp theo thứ tự người dùng chọn (lên/xuống) thay vì theo tên. */
export const ORDERED_MASTER_KINDS: MasterKind[] = ['freelanceStatuses', 'freelancePaymentStatuses'];
/** Danh mục có màu do người dùng chọn (hiển thị trên bảng / trang chi tiết). */
export const COLORED_MASTER_KINDS: MasterKind[] = ['freelanceStatuses', 'freelancePaymentStatuses'];

/**
 * Job có năm và Pre-sales / Post-sales / Warranty. Từ v1.5 Job Freelance là một bảng riêng (`freelance_jobs`),
 * `FREELANCE` chỉ còn trong kiểu dữ liệu để đọc bản ghi cũ.
 */
export const JOB_TYPES: JobType[] = ['MAIN'];
export const JOB_LABEL: Record<JobType, string> = { MAIN: 'Job Chính', FREELANCE: 'Job Freelance' };
export const WORK_CATEGORIES: WorkCategory[] = ['PRE_SALES', 'POST_SALES', 'WARRANTY'];
export const PROJECT_CATEGORIES: ProjectCategory[] = ['PRE_SALES', 'POST_SALES'];
export const CATEGORY_LABEL: Record<WorkCategory, string> = {
  PRE_SALES: 'Pre-sales',
  POST_SALES: 'Post-sales',
  WARRANTY: 'Warranty',
};
export const MASTER_LABEL: Record<MasterKind, string> = {
  clients: 'EU',
  brands: 'Hãng',
  salespersons: 'Sale',
  siPartners: 'Tên SI',
  departments: 'Phòng ban',
  freelanceStatuses: 'Tình trạng',
  freelanceHirers: 'Bên thuê',
  freelancePaymentStatuses: 'Trạng thái thanh toán',
  equipmentCategories: 'Phân loại',
  warrantyProjects: 'Dự án (Warranty)',
  freelanceCompanions: 'Người đồng hành',
};

/** File liên kết của dự án: bản vẽ AutoCAD, văn bản, Word, PDF, Excel (chỉ lưu đường dẫn, mở bằng ứng dụng mặc định). */
export const LINK_FILE_EXTENSIONS = ['dwg', 'txt', 'docx', 'pdf', 'xlsx'];
export const LINK_FILE_LABEL = '.dwg, .txt, .docx, .pdf, .xlsx';
export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];

export interface AppSettings {
  theme: Theme;
  urgentThresholdDays: number;
  attentionThresholdDays: number;
  imageQuotaMb: number;
  xlsxMaxMb: number;
  xlsxMaxRows: number;
  autoUpdate: boolean;
  /** Thư mục cha dùng gần nhất khi tạo thư mục dự án (mặc định cho lần sau). */
  projectRootDir: string | null;
  /** Tên hiển thị ở đầu sidebar (mặc định "My Workspace"). */
  workspaceName: string;
  updatedAt: string;
}

export type UpdateState = 'disabled' | 'idle' | 'checking' | 'downloading' | 'downloaded' | 'up-to-date' | 'error';

export interface UpdateStatus {
  state: UpdateState;
  currentVersion: string;
  version?: string;
  releaseNotes?: string;
  releaseDate?: string;
  percent?: number;
  error?: string;
  message?: string;
  checkedAt?: string;
}

export type AppEvent = { type: 'update'; status: UpdateStatus };
export type SettingsPatch = Partial<Omit<AppSettings, 'updatedAt'>>;

export interface MasterItem {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  usageCount: number;
  /** Chỉ có ở Sale: phòng ban của người đó. */
  departmentId?: string | null;
  departmentName?: string | null;
  /** Chỉ có ở danh mục có màu: mã màu #rrggbb, null = không màu. */
  color?: string | null;
  /** Chỉ có ở Hãng: đã bị xóa khỏi mục Kiến thức (Hãng còn dùng ở nơi khác nên chỉ ẩn). */
  knowledgeHidden?: boolean;
  /** Chỉ có ở Hãng: số bài Kiến thức của Hãng. */
  knowledgeCount?: number;
  /** Chỉ có ở Hãng: số bài Experience của Hãng. */
  experienceCount?: number;
  createdAt: string;
  updatedAt: string;
}

export type MasterDeleteStrategy = { replaceWithId: string } | { unlink: true } | null;

export interface JobYear {
  id: string;
  jobType: JobType;
  yearLabel: string;
  sortOrder: number;
  projectCount: number;
  warrantyCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface NamedRef {
  id: string;
  name: string;
}

export interface Project {
  id: string;
  /** Số thứ tự dự án (duy nhất), dùng trong tên thư mục "STT.Tên dự án_Tên SI_Hãng". */
  stt: number;
  jobYearId: string;
  jobType: JobType;
  yearLabel: string;
  workCategory: ProjectCategory;
  /** Ngày bắt đầu (tên cũ: Ngày tiếp nhận). */
  receivedDate: string | null;
  dueDate: string | null;
  projectName: string;
  /** EU (tên cũ: CĐT). */
  clientId: string | null;
  clientName: string | null;
  siId: string | null;
  siName: string | null;
  brands: NamedRef[];
  salespersonDepartment: string | null;
  /** Thư mục của dự án trên máy (tự tạo/đổi tên theo STT, tên, SI, Hãng). */
  folderPath: string | null;
  /** false = thư mục có sẵn do người dùng liên kết khi tạo dự án: không tự đổi tên/chuyển theo thông tin dự án. */
  folderAuto: boolean;
  salespersonId: string | null;
  salespersonName: string | null;
  note: string;
  /** Link ERP của dự án (không bắt buộc), '' = chưa có. */
  erpLink: string;
  /** Các file liên kết (theo thứ tự); filePath / fileName / fileExtension là file đầu tiên (null nếu không có). */
  files: LinkedFile[];
  filePath: string | null;
  fileName: string | null;
  fileExtension: string | null;
  priorityPoint: number;
  isCompleted: boolean;
  completedAt: string | null;
  hasImport: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectInput {
  /** undefined = tự lấy STT lớn nhất + 1; null = người dùng bỏ trống (báo lỗi). */
  stt?: number | null;
  jobYearId: string;
  workCategory: ProjectCategory;
  receivedDate: string | null;
  dueDate: string | null;
  projectName: string;
  clientId: string | null;
  siId?: string | null;
  brandIds?: string[];
  /** Thư mục cha chứa thư mục dự án; undefined = giữ nguyên (khi sửa) / không tạo thư mục. */
  folderParent?: string | null;
  /** Chỉ khi tạo mới: liên kết thư mục có sẵn (không tạo thư mục mới, không tự đổi tên). */
  folderLink?: string | null;
  salespersonId: string | null;
  note: string;
  /** Danh sách file liên kết (thay toàn bộ). Bỏ trống thì dùng filePath (một file) như client cũ. */
  files?: LinkedFile[];
  /** Link ERP; undefined (client cũ) = giữ nguyên khi sửa. */
  erpLink?: string;
  filePath?: string | null;
  fileName?: string | null;
  fileExtension?: string | null;
  priorityPoint: number;
}

/** Kết quả lưu dự án; `notice` = cảnh báo không chặn (ví dụ chưa đổi được tên thư mục vì đang mở). */
export type ProjectSaved = Project & { notice?: string };

export interface ProjectSaveOptions {
  /** Ghi một sự kiện "Cập nhật dự án" (kèm tóm tắt thay đổi) vào Calendar ngày hôm nay. */
  addToCalendar?: boolean;
  /** Ghi chú (HTML) của ngày hôm nay; undefined = không đổi, rỗng = xóa ghi chú hôm nay. */
  noteHtml?: string;
}

/** Ghi chú theo ngày: mỗi ngày một mục, sửa được mục của ngày cũ. */
export interface DayNote {
  id: string;
  noteDate: string;
  html: string;
  text: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectNote extends DayNote {
  projectId: string;
}

export interface FreelanceNote extends DayNote {
  jobId: string;
}

/** Một dòng của bảng Job Freelance. */
export interface FreelanceJob {
  id: string;
  stt: number;
  projectName: string;
  /** Bên thuê (danh mục riêng của Job Freelance). */
  hirerId: string | null;
  /** Tên Bên thuê để hiển thị ('' nếu chưa có). */
  hirer: string;
  startDate: string | null;
  statusId: string | null;
  statusName: string | null;
  paymentStatusId: string | null;
  paymentStatusName: string | null;
  statusColor: string | null;
  paymentStatusColor: string | null;
  /** Người đồng hành của job (danh mục riêng của Job Freelance), theo thứ tự chọn. */
  companions: { id: string; name: string }[];
  /** Tổng số lần đã thanh toán cho người đồng hành (mọi người). */
  companionPaymentCount: number;
  /** Bản chữ thuần của mọi ngày ghi chú (mới nhất trước). */
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface FreelanceInput {
  /** undefined = tự lấy STT lớn nhất + 1; null = người dùng bỏ trống (báo lỗi). */
  stt?: number | null;
  projectName: string;
  hirerId: string | null;
  startDate: string | null;
  statusId: string | null;
  /** Danh mục Trạng thái thanh toán của Job Freelance; bỏ trống = chưa có. */
  paymentStatusId?: string | null;
  /** Người đồng hành (thay toàn bộ); undefined (client cũ) = giữ nguyên. */
  companionIds?: string[];
}

/** Một lần thanh toán cho người đồng hành của một job Freelance (ngày tự ghi khi nhập). */
export interface CompanionPayment {
  id: string;
  jobId: string;
  companionId: string;
  paidDate: string;
  /** Số tiền (VNĐ, số nguyên). */
  amount: number;
  note: string;
  images: ImageRef[];
  createdAt: string;
  updatedAt: string;
}

export interface CompanionPaymentInput {
  amount: number;
  note: string;
  images: ImageRef[];
}

/** Mục Sự kiện tạm thời (dưới Kho thiết bị). */
export interface TempEvent {
  id: string;
  stt: number;
  name: string;
  eventDate: string | null;
  /** Các Hãng của sự kiện (danh mục dùng chung), theo thứ tự chọn. */
  brands: { id: string; name: string }[];
  /** Bản chữ thuần của mọi ngày ghi chú (mới nhất trước). */
  note: string;
  /** Thư mục trên máy liên kết với sự kiện (không bắt buộc). */
  folderPath: string | null;
  files: LinkedFile[];
  importCount: number;
  /** LOCAL = tự thêm trong app; GOOGLE = kéo về từ Google Calendar (tên / ngày / giờ do Google quản lý). */
  source: TempEventSource;
  /** Chỉ có ở sự kiện Google (null / '' với sự kiện local). */
  google: TempEventGoogleInfo | null;
  createdAt: string;
  updatedAt: string;
}

export type TempEventSource = 'LOCAL' | 'GOOGLE';

export interface TempEventGoogleInfo {
  calendarId: string;
  calendarName: string;
  /** HH:mm theo giờ máy; null = sự kiện cả ngày. */
  startTime: string | null;
  endTime: string | null;
  /** Ngày kết thúc (yyyy-mm-dd) khi khác ngày bắt đầu. */
  endDate: string | null;
  location: string;
  description: string;
  /** Link mở sự kiện trên Google Calendar. */
  link: string | null;
  /** Đã bị xóa trên Google nhưng còn ghi chú / file / Hãng / import trong app nên được giữ. */
  deleted: boolean;
  syncedAt: string | null;
}

/** Trạng thái kết nối Google Calendar (Client ID do người dùng tự tạo trên Google Cloud Console). */
export interface GoogleStatus {
  clientId: string;
  hasClientSecret: boolean;
  connected: boolean;
  /** Email tài khoản Google đã kết nối. */
  account: string | null;
  /** Lịch đã chọn ở lần đồng bộ trước. */
  calendarIds: string[];
  lastSyncMonth: string | null;
  lastSyncAt: string | null;
}

export interface GoogleCalendarInfo {
  id: string;
  name: string;
  primary: boolean;
  color: string | null;
}

export interface GoogleSyncResult {
  month: string;
  added: number;
  updated: number;
  removed: number;
  /** Đã xóa trên Google nhưng còn dữ liệu local → giữ, đánh dấu. */
  kept: number;
  total: number;
}

export interface TempEventInput {
  /** undefined = tự lấy STT lớn nhất + 1; null = người dùng bỏ trống (báo lỗi). */
  stt?: number | null;
  name: string;
  eventDate: string | null;
  brandIds: string[];
}

export interface FreelanceSaveOptions {
  /** Ghi chú (HTML) của ngày hôm nay; undefined = không đổi, rỗng = xóa ghi chú hôm nay. */
  noteHtml?: string;
}

/** Mục Password: chỉ trả về cờ có mật khẩu, mật khẩu thật lấy qua revealPassword. */
export interface PasswordEntry {
  id: string;
  siteName: string;
  username: string;
  url: string;
  /** Ghi chú tự do, chèn được link `[Tên](link)` hoặc dán link thẳng. Không mã hóa. */
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface PasswordInput {
  siteName: string;
  username: string;
  /** Bắt buộc khi tạo; khi sửa undefined = giữ nguyên. */
  password?: string;
  url: string;
  note?: string;
}

export interface OnlineTool {
  id: string;
  name: string;
  purpose: string;
  url: string;
  createdAt: string;
  updatedAt: string;
}

export interface OnlineToolInput {
  name: string;
  purpose: string;
  url: string;
}

/** Import hàng loạt từ .xlsx vào Pre-sales / Post-sales / Warranty của một năm, hoặc bảng Job Freelance. */
export type BulkTarget = 'PRE_SALES' | 'POST_SALES' | 'WARRANTY' | 'FREELANCE';

export type BulkValue = string | number | null;

export interface BulkRowInput {
  /** Số dòng trong sheet (bắt đầu từ 1) để báo lỗi. */
  rowNumber: number;
  values: Record<string, BulkValue>;
}

export interface BulkImportSpec {
  target: BulkTarget;
  /** Bắt buộc với Pre-sales / Post-sales / Warranty. */
  jobYearId?: string;
  rows: BulkRowInput[];
  /** Pre/Post-sales: tạo thư mục "STT.Tên dự án_Tên SI_Hãng" cho từng dự án trong thư mục này. */
  folderParent?: string | null;
  workbookSignature?: string;
  mappings?: ColumnMappingRecord[];
}

export interface BulkImportResult {
  created: number;
  skipped: { rowNumber: number; error: string }[];
  /** Mục mới được thêm vào danh mục (EU, Hãng, Tình trạng…) vì chưa có. */
  newMasters: { kind: MasterKind; name: string }[];
  /** Cảnh báo không chặn (vd thư mục đã có sẵn được liên kết). */
  notices: string[];
}

export interface ProjectNoteInput {
  noteDate: string;
  html: string;
}

export interface LinkedFile {
  path: string;
  name: string;
  extension: string;
}

export interface FileCheck {
  exists: boolean;
  accessible: boolean;
  message?: string;
}

export type CellValue = string | number | boolean | null;

export interface WorkbookSheet {
  name: string;
  rows: CellValue[][];
  rowCount: number;
  colCount: number;
  truncated: boolean;
}

export interface ColumnMappingRecord {
  sheetName: string;
  sourceColumn: string;
  targetField: string;
}

export interface WorkbookData {
  fileName: string;
  filePath: string;
  sizeBytes: number;
  signature: string;
  sheets: WorkbookSheet[];
  savedMappings: ColumnMappingRecord[];
  warnings: string[];
}

export interface ImportedInfoRow {
  fieldKey: string;
  fieldLabel: string;
  fieldValue: string;
}

export interface ImportedRequirement {
  roundNumber: number;
  content: string;
  createdDate: string | null;
}

export interface ImportedItem {
  model: string;
  brand: string;
  description: string;
}

/** Chủ sở hữu bảng import: dự án Pre/Post-sales hoặc Sự kiện tạm thời. */
export interface ImportOwner {
  kind: 'project' | 'event';
  id: string;
}

export interface ImportPayload {
  sourceFileName: string;
  sourcePath: string | null;
  sheetNames: string[];
  workbookSignature: string;
  info: ImportedInfoRow[];
  requirements: ImportedRequirement[];
  items: ImportedItem[];
  mappings: ColumnMappingRecord[];
  /** Tên tab đề xuất (vd "Tên file - Tên sheet" khi workbook có nhiều sheet); bỏ trống = tên file bỏ đuôi. */
  tabName?: string;
}

export interface ProjectImport {
  id: string;
  projectId: string;
  /** Tên tab (mặc định là tên file bỏ đuôi), đổi được; không trùng trong cùng dự án. */
  name: string;
  /** Thứ tự tab từ trái sang phải. */
  sortOrder: number;
  sourceFileName: string;
  sourcePath: string | null;
  sheetNames: string[];
  importedAt: string;
  status: string;
  info: ImportedInfoRow[];
  requirements: ImportedRequirement[];
  items: ImportedItem[];
}

export interface ImageRef {
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface WarrantyRecord {
  id: string;
  /** Số thứ tự trong năm (duy nhất trong năm đó). */
  stt: number;
  jobYearId: string;
  jobType: JobType;
  yearLabel: string;
  model: string;
  brandId: string | null;
  brandName: string | null;
  siId: string | null;
  siName: string | null;
  ipAddress: string;
  username: string;
  hasPassword: boolean;
  macAddress: string;
  serialNumber: string;
  receivedDate: string | null;
  testedDate: string | null;
  customerReport: string;
  inspection: string;
  result: string;
  resolution: string;
  caseNumber: string;
  /** Dự án Pre-sales / Post-sales liên quan (một trong hai: projectId hoặc projectEntryId). */
  projectId: string | null;
  /** Dự án nhập mới ở Warranty, lưu trong danh mục "Dự án (Warranty)". */
  projectEntryId: string | null;
  /** Tên dự án để hiển thị ("STT. Tên" với dự án Pre/Post-sales). */
  projectName: string | null;
  images: ImageRef[];
  createdAt: string;
  updatedAt: string;
}

export interface WarrantyInput {
  /** undefined = tự lấy STT lớn nhất trong năm + 1; null = người dùng bỏ trống (báo lỗi). */
  stt?: number | null;
  jobYearId: string;
  model: string;
  brandId: string | null;
  siId?: string | null;
  ipAddress: string;
  username: string;
  /** undefined = giữ nguyên mật khẩu cũ, '' = xóa mật khẩu. */
  password?: string;
  /** Duplicate: dùng lại mật khẩu (đã mã hóa) của bản ghi này khi `password` để undefined. */
  copyPasswordFrom?: string;
  macAddress: string;
  serialNumber: string;
  receivedDate: string | null;
  testedDate: string | null;
  customerReport: string;
  inspection: string;
  result: string;
  resolution: string;
  caseNumber: string;
  /** undefined (client cũ) = giữ nguyên dự án. Chỉ được chọn một trong hai. */
  projectId?: string | null;
  projectEntryId?: string | null;
  images: ImageRef[];
}

/** Một lần cho mượn / trả thiết bị trong Kho thiết bị (log theo ngày). */
export interface EquipmentLoan {
  id: string;
  equipmentId: string;
  siId: string | null;
  siName: string | null;
  salespersonId: string | null;
  salespersonName: string | null;
  borrowDate: string;
  /** Ngày hẹn trả. */
  dueDate: string | null;
  /** Ngày trả thực tế (ghi khi bấm "Đã hoàn trả"); null = đang mượn. */
  returnDate: string | null;
  reason: string;
  returnCondition: string;
  images: ImageRef[];
  createdAt: string;
  updatedAt: string;
}

/** Thiết bị trong Kho thiết bị — quản lý riêng, không thuộc Job Chính. STT duy nhất trong cả kho. */
export interface EquipmentItem {
  id: string;
  stt: number;
  productName: string;
  categoryId: string | null;
  categoryName: string | null;
  brandId: string | null;
  brandName: string | null;
  serialNumber: string;
  description: string;
  handoverDate: string | null;
  /** Nhập tay; tự lấy theo "Tình trạng khi trả" khi ghi lần trả mới nhất. */
  condition: string;
  /** Theo lần mượn chưa hoàn trả (null = trong kho); chỉ đọc, đổi qua lịch sử mượn/trả. */
  currentBorrowDate: string | null;
  currentDueDate: string | null;
  images: ImageRef[];
  /** Lịch sử mượn/trả, mới nhất trước (theo Ngày mượn). */
  loans: EquipmentLoan[];
  createdAt: string;
  updatedAt: string;
}

export interface EquipmentInput {
  /** undefined = tự lấy STT lớn nhất + 1; null = người dùng bỏ trống (báo lỗi). */
  stt?: number | null;
  productName: string;
  categoryId: string | null;
  brandId: string | null;
  serialNumber: string;
  description: string;
  handoverDate: string | null;
  condition: string;
  images: ImageRef[];
}

export interface EquipmentLoanInput {
  siId: string | null;
  salespersonId: string | null;
  borrowDate: string;
  dueDate: string | null;
  /** Ngày trả thực tế; null = chưa hoàn trả. */
  returnDate: string | null;
  reason: string;
  returnCondition: string;
  images: ImageRef[];
}

export interface ExperienceRecord {
  id: string;
  brandId: string;
  brandName: string;
  experienceDate: string;
  projectId: string | null;
  projectText: string | null;
  projectExists: boolean;
  deviceModel: string;
  event: string;
  webUrl: string;
  localPath: string;
  images: ImageRef[];
  createdAt: string;
  updatedAt: string;
}

export interface ExperienceInput {
  brandId: string;
  experienceDate: string;
  projectId: string | null;
  projectText: string | null;
  deviceModel: string;
  event: string;
  webUrl: string;
  localPath?: string;
  images: ImageRef[];
}

export interface KnowledgeRecord {
  id: string;
  brandId: string | null;
  brandName: string | null;
  knowledgeDate: string;
  title: string;
  deviceModel: string;
  content: string;
  webUrl: string;
  localPath: string;
  images: ImageRef[];
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeInput {
  brandId: string | null;
  knowledgeDate: string;
  title: string;
  deviceModel: string;
  content: string;
  webUrl: string;
  localPath?: string;
  images: ImageRef[];
}

export type PlaceCategory = 'WEBSITE' | 'APP' | 'PLACE';
export const PLACE_CATEGORIES: PlaceCategory[] = ['WEBSITE', 'APP', 'PLACE'];
export const PLACE_CATEGORY_LABEL: Record<PlaceCategory, string> = { WEBSITE: 'Website', APP: 'App', PLACE: 'Địa điểm' };

/** Một dòng trong bảng Kiến thức › Website - App - Địa điểm. */
export interface KnowledgePlace {
  id: string;
  /** null = chưa phân loại. */
  category: PlaceCategory | null;
  name: string;
  /** Ghi chú tự do, chèn được link. */
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgePlaceInput {
  category: PlaceCategory | null;
  name: string;
  note: string;
}

export type CalendarEventKind = 'PROJECT_START' | 'PROJECT_UPDATE' | 'CUSTOM';

export const CALENDAR_KIND_LABEL: Record<CalendarEventKind, string> = {
  PROJECT_START: 'Bắt đầu dự án',
  PROJECT_UPDATE: 'Cập nhật dự án',
  CUSTOM: 'Sự kiện khác',
};

export const CALENDAR_COLORS = ['sage', 'blue', 'teal', 'amber', 'red', 'purple', 'gray'] as const;
export type CalendarColor = (typeof CALENDAR_COLORS)[number];

export interface CalendarEvent {
  id: string;
  eventDate: string;
  startTime: string | null;
  endTime: string | null;
  title: string;
  note: string;
  color: CalendarColor | null;
  kind: CalendarEventKind;
  projectId: string | null;
  projectName: string | null;
  projectExists: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEventInput {
  eventDate: string;
  startTime: string | null;
  endTime: string | null;
  title: string;
  note: string;
  color: CalendarColor | null;
  projectId: string | null;
}

/** Nguồn hiển thị trên Calendar. Sự kiện tự tạo không liên kết dự án không thuộc nguồn nào (luôn hiện). */
export type CalendarSource = 'MAIN' | 'FREELANCE' | 'EXPERIENCE';

/**
 * Mục Calendar sinh trực tiếp từ dữ liệu Job Freelance / Kinh nghiệm (không lưu riêng nên luôn khớp khi sửa/xóa):
 * PROJECT_START = ngày bắt đầu job / ngày của kinh nghiệm; PROJECT_UPDATE = ngày có ghi chú / ngày sửa.
 */
export interface CalendarFeedItem {
  key: string;
  source: 'FREELANCE' | 'EXPERIENCE';
  kind: 'PROJECT_START' | 'PROJECT_UPDATE';
  date: string;
  title: string;
  subtitle: string;
  note: string;
  /** Id job Freelance / bản ghi Kinh nghiệm. */
  targetId: string;
  brandId?: string;
}

export interface CalendarQuery {
  from?: string;
  to?: string;
  projectId?: string;
}

export type SearchMode = 'name' | 'si' | 'serial' | 'brand' | 'model' | 'note';

export const SEARCH_MODE_LABEL: Record<SearchMode, string> = {
  name: 'Tên dự án',
  si: 'Tên SI',
  serial: 'Serial number',
  brand: 'Hãng',
  model: 'Model / Mã TB',
  note: 'Ghi chú',
};

export interface SearchQuery {
  mode: SearchMode;
  text: string;
  /** Lọc theo Ngày bắt đầu (dự án) / Ngày nhận (Warranty); tìm theo Ghi chú thì lọc theo ngày của ghi chú. */
  from?: string | null;
  to?: string | null;
  limit?: number;
}

export interface SearchHit {
  kind: 'project' | 'warranty' | 'freelance' | 'equipment' | 'event' | 'password' | 'place';
  id: string;
  title: string;
  subtitle: string;
  /** Giá trị khớp với từ khóa (tên SI, serial, model…). */
  matched: string;
  date: string | null;
  jobType: JobType;
  /** Rỗng với Job Freelance (không chia năm). */
  jobYearId: string;
  yearLabel: string;
  workCategory: WorkCategory | null;
}

export interface XlsxExport {
  defaultName: string;
  sheetName: string;
  rows: (string | number | null)[][];
  /** Chỉ số các cột chứa ngày ISO (YYYY-MM-DD): ghi thành ô ngày của Excel, hiển thị mm/dd/yyyy. */
  dateColumns?: number[];
  /** Chỉ số các cột nội dung nhiều dòng: bật "Wrap text" + căn trên để Excel hiện đủ các dòng. */
  wrapColumns?: number[];
}

/** Ghi chú theo ngày dạng chữ thuần (đã bỏ ảnh/định dạng), dùng khi xuất file. */
export interface NoteTextRow {
  projectId: string;
  noteDate: string;
  text: string;
}

export interface BackupInfo {
  path: string;
  fileName: string;
  createdAt: string;
  appVersion: string;
  counts: Record<string, number>;
}

export interface StorageUsage {
  bytes: number;
  count: number;
  quotaMb: number;
}

export interface DataLocationInfo {
  dataDir: string;
  defaultDir: string;
  isDefault: boolean;
  /** Vị trí cũ còn bản dữ liệu (sau khi chuyển), null nếu đã dọn hoặc không có. */
  previousDir: string | null;
  sizeBytes: number;
}

export interface AppInfo {
  version: string;
  dataDir: string;
  encryption: 'os' | 'fallback';
}

/** MAIN = dự án Pre/Post-sales, FREELANCE = job Freelance, TASK = việc tự nhập (chỉ có tên). */
export type TodoKind = 'MAIN' | 'FREELANCE' | 'TASK';

/** `todoDate` của mục "Vô thời hạn" (việc không gắn ngày, luôn hiện cạnh các ngày). */
export const TODO_NO_DATE = '';
export const TODO_NO_DATE_LABEL = 'Vô thời hạn';

/** Một việc trong To-do list của một ngày: một dự án Job Chính (Pre-sales / Post-sales), một job Freelance hoặc việc tự nhập. */
export interface TodoItem {
  id: string;
  /** Ngày yyyy-mm-dd, hoặc `TODO_NO_DATE` ('') với việc Vô thời hạn. */
  todoDate: string;
  kind: TodoKind;
  /** Id dự án (MAIN) hoặc job Freelance (FREELANCE); null với việc tự nhập. */
  targetId: string | null;
  stt: number | null;
  title: string;
  /** Pre-sales / Post-sales kèm năm, hoặc "Job Freelance". */
  scope: string;
  /** Tình trạng / trạng thái hiện tại của job (để nhìn nhanh). */
  status: string | null;
  sortOrder: number;
  /** Thời điểm bấm "Đã hoàn thành"; null = chưa xong. */
  doneAt: string | null;
}

export interface TodoTarget {
  kind: Exclude<TodoKind, 'TASK'>;
  targetId: string;
}
