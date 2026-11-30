# CLAUDE.md — TaskFlow

Hướng dẫn làm việc lâu dài cho Claude Code. Tài liệu nghiệp vụ chi tiết nằm trong `docs/`, không lặp lại ở đây.

## 1. Tổng quan
TaskFlow: web app **quản lý công việc cá nhân**. Mỗi user chỉ thấy và thao tác dữ liệu của mình. Không phải công cụ quản lý nhóm (không giao việc, chia sẻ, chat, nhóm, thanh toán, avatar).
Chi tiết: `docs/requirements/`, `docs/business-analysis/`.

## 2. Tech Stack
- Backend: .NET 10, C#, ASP.NET Core Web API (Controllers), EF Core (Code First), Npgsql, FluentValidation, JWT Bearer.
- DB: PostgreSQL 16 (Docker).
- Frontend: Angular (standalone components) + NG-ZORRO.
- Test: xUnit; Integration test dùng Testcontainers PostgreSQL.
- Không thêm công nghệ/package ngoài stack khi chưa được xác nhận (không MediatR, AutoMapper, Serilog... trừ khi có lý do và được duyệt).

## 3. Kiến trúc (Clean Architecture)
```
API ──► Application ──► Domain
 │          ▲
 └► Infrastructure ─┘      (Infrastructure → Application → Domain)
```
- **Domain**: Entities, Enums, domain rules, `DomainException`. Không phụ thuộc gì.
- **Application**: Services theo nhóm (Auth, Tasks, Dashboard, Profile), DTOs, Validators, interfaces (`IAppDbContext`, `ICurrentUser`, `IJwtTokenService`, `IPasswordHasher`...). Không tham chiếu Infrastructure.
- **Infrastructure**: `AppDbContext`, EF configurations, migrations, JWT, password hashing.
- **API**: Controllers (mỏng), middleware, DI, auth config, Swagger. Chỉ API tham chiếu Infrastructure (để đăng ký DI).
- Application truy cập dữ liệu qua `IAppDbContext` (do Infrastructure cài đặt). Không dùng Repository pattern.

## 4. Cấu trúc thư mục
```
backend/src/{TaskManagement.Domain,Application,Infrastructure,API}
backend/tests/{TaskManagement.UnitTests,IntegrationTests}
frontend/            Angular app: src/app/{core,shared,layout,features/{auth,dashboard,tasks,profile}}
docs/{requirements,business-analysis,architecture,database,api,ui-design}
.claude/skills/      Skill thiết kế frontend (xem mục 11)
docker-compose.yml   PostgreSQL local
```

## 5. Coding Conventions
- C#: nullable bật, file-scoped namespace, `async` + `CancellationToken` ở mọi I/O, tên `PascalCase`; interface có tiền tố `I`.
- Không business logic trong Controller; Controller không truy cập DbContext.
- Business rule nằm ở Domain/Application; Backend là nơi cuối cùng thực thi.
- Không để TODO, placeholder, mock data trong tính năng đã tuyên bố xong.
- Angular: standalone + lazy routes, reactive forms, tách component / service / model; không nhét logic vào một component. Không dùng dữ liệu giả khi đã nối API.
- Comment chỉ giải thích "vì sao", không mô tả code.

## 6. Dependency Rules
- Domain → không gì. Application → Domain. Infrastructure → Application (+Domain). API → Application + Infrastructure.
- Vi phạm chiều tham chiếu là lỗi; kiểm tra khi thêm `ProjectReference`.

## 7. Database Conventions
- EF Core Code First; mọi thay đổi schema qua migration có tên rõ nghĩa. Không sửa migration đã áp dụng.
- Cấu hình bằng `IEntityTypeConfiguration<T>`, không dùng data annotation trong Domain.
- Thời gian lưu `timestamptz` (UTC). Enum lưu INT (Status: Todo=0, InProgress=1, Completed=2; Priority: Low=0, Medium=1, High=2).
- `Tasks.UserId` FK → `Users.Id` `ON DELETE CASCADE`. `Users.Email` unique (so khớp không phân biệt hoa thường: lưu email đã chuẩn hóa lowercase).
- Truy vấn chỉ đọc dùng `AsNoTracking`. Luôn phân trang danh sách.

## 7a. Bảo mật
- `UserId` lấy từ claim JWT qua `ICurrentUser`, **không bao giờ** tin UserId từ client.
- Mọi truy vấn task lọc theo user hiện tại. Task của người khác → **404** (không 403).
- Không lưu secret trong source; dùng env var / user-secrets. Không trả `PasswordHash`.

## 8. API Conventions
- REST, prefix `/api`. Thành công trả dữ liệu trực tiếp; danh sách: `{ items, page, pageSize, totalCount }`.
- Lỗi: RFC 7807 `ProblemDetails` (+ `errors` cho validation), xử lý tập trung bằng `IExceptionHandler`.
- Mã trạng thái: 200/201/204, 400 (validation), 401, 404, 409 (trùng email), 500.
- Enum trong JSON là chuỗi (`"InProgress"`). Thời gian ISO 8601 UTC.
- Swagger/OpenAPI bật ở môi trường Development.

## 9. Testing Conventions
- Unit tests: Domain rules, validators, logic thuần. Không phụ thuộc DB.
- Integration tests: API thật + PostgreSQL thật qua Testcontainers (cần Docker). Phải có test cô lập dữ liệu giữa hai user, filter/sort/pagination, trường hợp biên.
- Test kiểm tra hành vi, không viết cho có. Sửa lỗi trước khi sang task phụ thuộc.

## 10. Lệnh thường dùng
```bash
cp .env.example .env                       # lần đầu: đổi mật khẩu, sinh Jwt__Key (openssl rand -base64 48); .env bị gitignore
docker compose up -d --wait                # PostgreSQL 16 trên 127.0.0.1:5432
scripts/taskflow install                   # cài bản dùng riêng trên Mac (TaskFlow.app); lệnh start/stop/backup/update: scripts/taskflow help
docker compose --profile app up -d --build --wait   # tùy chọn: cả api + web (nginx) tại :8080; migrate: --profile tools run --rm migrate

cd backend
dotnet tool restore                        # lần đầu: cài dotnet-ef (local tool)
dotnet build TaskManagement.slnx           # warnings là lỗi; phải sạch
dotnet test  TaskManagement.slnx           # integration test cần Docker (Testcontainers)

set -a; . ../.env; set +a                  # nạp biến môi trường cho các lệnh dưới
dotnet tool run dotnet-ef database update --project src/TaskManagement.Infrastructure --startup-project src/TaskManagement.API
dotnet tool run dotnet-ef migrations add <Ten> --project src/TaskManagement.Infrastructure --startup-project src/TaskManagement.API --output-dir Persistence/Migrations
ASPNETCORE_URLS=http://localhost:5095 dotnet run --project src/TaskManagement.API   # Swagger: /swagger

cd frontend && npx -y npm@11 install      # npm 10.9 (đi kèm Node 22) lỗi "edgesOut" với cây phụ thuộc này
cd frontend && npm start                   # http://localhost:4200, proxy /api -> http://localhost:5095 (cần Backend đang chạy)
cd frontend && npm test                    # Vitest qua `ng test` (thêm --watch=false trong script/CI)
cd frontend && npm run build               # production, có ngân sách bundle (cảnh báo 1,2 MB)
```
Cập nhật mục này khi cấu trúc thay đổi.

Gotchas đã gặp:
- `dotnet ef` cần biến `ConnectionStrings__DefaultConnection`, nếu thiếu sẽ báo lỗi rõ ràng (cố ý, không có giá trị mặc định).
- API không khởi động nếu thiếu `ConnectionStrings:DefaultConnection` hoặc `Jwt:Key` < 32 byte (cố ý, fail fast).
- Analyzer ở mức `latest-recommended` + warnings-as-errors: dùng `[LoggerMessage]` thay cho `logger.LogX(...)`; thư mục `Migrations` được đánh dấu generated code trong `.editorconfig`.
- Record DTO: attribute validation đặt trên tham số constructor, không dùng `[property: ...]`.
- Frontend: `theme.less` là nguồn token duy nhất (xuất `--tf-*`); component NG-ZORRO mới phải được thêm vào danh sách `@import` trong đó, nếu không sẽ không có style. Mọi `<a nz-button>` đã được căn lại ở `styles.scss`.
- Frontend: sau khi submit form không hợp lệ phải gọi `revealAllErrors(form)`; `markAllAsTouched()` một mình không làm `nz-form-control` hiện lỗi.
- Frontend: route cha có `path: ''` và `children` cũng khớp `/`. Trang cho khách phải có đường dẫn tường minh, nếu không `guestGuard` gây vòng lặp chuyển hướng vô hạn (đã có test hồi quy; lỗi này làm treo cả bộ test vì vòng lặp là microtask).
- Frontend: overlay NG-ZORRO (dropdown, drawer) trong jsdom cần chuỗi sự kiện chuột đầy đủ và chờ timer thật; drawer dùng `NzDrawerService` (không phải `<nz-drawer>`) để không để link ẩn trong DOM.
- Frontend: chạy test có thể treo nếu có vòng lặp đồng bộ; dùng script có giới hạn thời gian, không dùng `perl alarm` (không diệt được tiến trình con của npx).
- Frontend: `NzModalService` không `providedIn: 'root'` (khác `NzMessageService`); `ConfirmService` cần `importProvidersFrom(NzModalModule)` trong `app.config.ts`. Thiếu nó thì trang chi tiết/danh sách sập khi chạy thật (`NG0201`) mà unit test mock không thấy; `app.config.spec.ts` dùng đúng provider thật để bắt lỗi dạng này.
- Frontend: ô chọn ngày kèm giờ (`nzShowTime`) chỉ chốt giá trị sau khi bấm "Ok" và giá trị gõ tay không được chấp nhận; dùng ô chọn **ngày** để chọn là xong. Nhấn Enter trong ô chọn ngày không được gửi form (`keepPickerEnterFromSubmitting`).
- Frontend: lỗi từ server phải `markAsDirty/Touched` **trước** `setErrors`, nếu không ô chưa chạm tới không hiện lỗi; sửa bất kỳ ô nào thì xóa mọi lỗi từ server.
- Frontend: `Validators.required` coi chuỗi toàn khoảng trắng là hợp lệ; dùng thêm `notBlankValidator`.
- Frontend: custom element mới (`<tf-...>`) mặc định là `display: inline`; component cần chiều rộng phải đặt `:host { display: block }`.
- Frontend: `ng-zorro` overlay/pagination trong jsdom cần `provideNzI18n(vi_VN)` + `LOCALE_ID 'vi'` (xem `features/tasks/test-support.ts`); hộp thoại chỉ đóng sau animation CSS nên không thể kiểm bằng jsdom, chỉ kiểm nội dung.
- Frontend: kiểm tra trình duyệt thật tìm ra nhiều lỗi mà unit test không thấy (provider thiếu, bố cục, mất dữ liệu ở ô ngày); sau mỗi tính năng UI phải xem bằng trình duyệt với Backend thật.
- Frontend: `ng new` tự tạo `.vscode/mcp.json` đăng ký một MCP server; đã xóa vì chưa được yêu cầu.
- Frontend (Lịch ngày): test dùng ngày thật sẽ vỡ khi sang ngày mới; ghim `Date` trong spec. Khối kết thúc đúng 24:00 là hợp lệ (không phải qua nửa đêm). Khi sửa SCSS hàng loạt bằng script, kiểm tra lại selector kép (một lần thay sai làm gạch ngang mọi tiêu đề).
- Production/Docker: CSP của nginx cấm script inline nên `angular.json` tắt `inlineCritical`; bật lại sẽ làm trang trắng lỗi CSP. `ForwardedHeaders:Enabled` thiếu danh sách proxy thì API không khởi động (cố ý).
- Frontend (v2): mọi chuỗi giao diện nằm trong `core/i18n/messages/{vi,en}.ts` (khóa có kiểu); dùng `{{ 'khóa' | t }}` hoặc `i18n.t()`. Thêm khóa vào **cả hai** file (test `messages.spec.ts` kiểm cùng khóa và cùng tham số). Hàm thuần nhận `t` tùy chọn (mặc định tiếng Việt) để test không cần TestBed.
- Frontend (v2): màu chỉ dùng token `--tf-*` (có bộ sáng và tối); chữ trên nền màu dùng `--tf-on-color`. NG-ZORRO đọc `var(--tf-*)` nên đừng đưa biến đã qua hàm Less vào `theme.less` (build lỗi `shade`/`darken`).
- Frontend (v2): test chạy với trình duyệt giả tiếng Việt và "giảm chuyển động" (`src/test-setup.ts`): số hiện giá trị cuối ngay, không có confetti. Test hoạt họa phải tự thay `matchMedia`.
- Frontend (v2): chuyển động chỉ CSS + View Transitions + rAF; `prefers-reduced-motion` phải tắt hết. Không thêm thư viện chuyển động.
- macOS: ứng dụng mở từ Finder không đọc được `~/Documents` (TCC, báo "Operation not permitted"), nên `scripts/taskflow install` chạy từ bản sao ở `~/Library/Application Support/TaskFlow/app`; sửa mã xong phải `scripts/taskflow update`. Gói `.app` tự tạo bằng script không bị quarantine nên mở được ngay.
- Ứng dụng Mac độc lập (`desktop/`, ADR-19): terminal của VS Code đặt `ELECTRON_RUN_AS_NODE=1` nên chạy Electron từ đó thoát ngay, không báo lỗi (chỉ log `task_name_for_pid`); dùng `env -u ELECTRON_RUN_AS_NODE`. `open` từ terminal đó cũng truyền biến này. bash trên macOS là 3.2 (không có `declare -A`); trong zsh đừng đặt biến vòng lặp tên `path` (nó gắn với `PATH`). Không có `playwright` trong `desktop/`; kiểm thử bằng cách chạy app với `TASKFLOW_USER_DATA`/`TASKFLOW_HIDDEN=1` rồi gọi API qua cổng loopback (`lsof -p <pid API>`).
- Enum trong JSON là PascalCase (`"Year"`, `"InProgress"`): frontend phải chuẩn hóa nếu so sánh với giá trị thường (báo cáo năm từng sai nhãn vì so `'year'` với `"Year"`; test frontend phải mock đúng dạng API thật). Menu `nz-dropdown` ở hàng sát thanh tab dưới phải mở lên trên (`placeMenu`).
- Ứng dụng Mac: đăng nhập nằm trong `localStorage` theo origin (có cổng), nên cổng API phải cố định giữa các lần mở (`stablePort`). Kiểm tra bền vững phiên bằng `--remote-debugging-port=9333` rồi gọi CDP (`Runtime.evaluate`) từ Node 22, không cần Playwright.
- Frontend (điện thoại): View Transitions vẽ trang cũ/mới thành lớp riêng nằm trên mọi thứ không có `view-transition-name`; phần tử `fixed` như thanh tab dưới (`tf-tabbar`) phải tự có tên để nằm trên cùng, nếu không bị trang đang trượt che khuất trong lúc chuyển. Kiểm bằng cách làm chậm `::view-transition-*(tf-main)` rồi chụp giữa chừng.
- Frontend: danh sách việc (`.tf-list-page`) và trang tạo/sửa việc (`.tf-form-page`) vừa khít cửa sổ, chỉ vùng bên trong cuộn (`.list-box__scroll`, `.task-form__fields`); chiều cao tính từ `100dvh` trừ header, padding của `.content` và thanh tab, nên đổi padding của `.content` ở `shell.component.scss` thì phải sửa công thức trong `styles.scss`. Shell dùng `dvh` (không phải `vh`) để trang không cuộn thừa trên điện thoại.
- Frontend: `BrowseMemory` (core/navigation) nhớ trang danh sách (kèm bộ lọc), Lịch (ngày/tuần), Tổng quan hoặc Hồ sơ gần nhất từ sự kiện router; `backTarget` cho biết nút quay lại và việc xóa ở chi tiết dẫn đâu; trang tạo/sửa việc dùng nó (`whereAfterSave`) để quay về đúng nơi, và các trang chi tiết/sửa/tạo cố ý không ghi đè bộ nhớ. Tham số `highlight` chỉ là yêu cầu một lần, luôn được gỡ khỏi địa chỉ sau khi dùng.
- Hạn hoàn thành (`DueDate`) do `TaskSchedule.DueFor` tính ở Application (bắt đầu + thời lượng), không nhập tay; Domain vẫn nhận `dueDate` nên seed trong test đặt được hạn tùy ý. Form chỉ gửi lại hạn cũ của việc không có giờ bắt đầu để không xóa dữ liệu cũ. Gợi ý tiêu đề dùng `nz-autocomplete` (đã thêm vào `theme.less`); khung gợi ý rỗng bị ẩn bằng `:has()` trong `styles.scss`.
- Frontend: `.shell` cao đúng `100dvh` và `overflow: hidden`; header và menu trái không dùng `sticky` (chúng không cuộn), chỉ `.content` cuộn (`overscroll-behavior: contain`) và được về đầu trang khi đổi đường dẫn (ShellComponent). Trang cần đầu cố định dùng `.tf-list-page`/`.tf-form-page` với vùng cuộn riêng. Trang đăng nhập (auth layout) vẫn cuộn cả trang.
- Ứng dụng Mac (nhắc việc, ADR-21): đóng cửa sổ chỉ ẩn, app ở lại thanh menu; `window-all-closed` cố ý không thoát. `window.close()` từ trang hủy cửa sổ mà không bắn `close`, nên `showWindow` tạo lại cửa sổ. Sau mỗi lần build lại gói, macOS hỏi quyền Keychain; phải bấm "Luôn cho phép" thì app mới khởi động tiếp. Cổng 5432 có thể thuộc dự án khác (`classfund-postgres`): không đụng, thử bằng container tạm ở cổng khác.
- Frontend: hiệu ứng xuất hiện lần lượt (`.tf-rise`/`.tf-pop`) trễ `min(--i, 8) × 70ms`; trễ theo `--i` không giới hạn làm thẻ thứ 50 chờ 3,5 giây, cuộn xuống thấy danh sách trống. Lịch tuần (`week-grid`) và Lịch ngày dùng chung style khối việc ở `schedule/_timeline.scss` (`@use`). Máy chủ chỉ trả tối đa 50 việc mỗi lời gọi nên một tuần được lấy bằng 7 lời gọi theo ngày. Cổng 4200 có thể thuộc dự án khác (ClassFund): chạy `ng serve --port 4201`; proxy vẫn trỏ 5095.
- Frontend: nội dung ẩn chỉ dành cho trình đọc màn hình (`.tf-visually-hidden`) phải đặt trên thẻ khối (`div`/`span`), không đặt trên `table`: `overflow: hidden` không cắt bảng về 1px, và bảng `position: absolute` vẫn kéo dài vùng cuộn của trang (từng để ~130px trống dưới báo cáo Tổng quan). `tf-block-actions` (ba nút vàng/xanh/đỏ) nằm ở `shared/ui`, dùng cho lịch (phủ lên khối, hiện khi rê chuột) và danh sách (`[inline]="true"`, luôn hiện); bấm lại nút của trạng thái hiện tại đưa việc về Todo.
- Bản cài để gửi người khác: `desktop/scripts/build.sh --release` (gọi `make-release.sh`) tạo `release/TaskFlow-<phiên bản>-AppleSilicon.dmg` và `release/HUONG-DAN-CAI-DAT.txt` (hướng dẫn bằng tiếng Việt sinh từ script; sửa nội dung ở `make-release.sh`). `release/` bị gitignore. Dữ liệu người dùng ở `~/Library/Application Support/TaskFlow Desktop` (không phải `TaskFlow`). Chưa notarize nên Gatekeeper chặn lần mở đầu trên máy khác.
- Bản Windows: `desktop/scripts/build-win.sh` (chạy trên Mac, cần `brew install sevenzip`) tạo `release/TaskFlow-Setup-<phiên bản>-x64.exe` bằng `electron-builder.win.yml`; chưa từng chạy trên Windows thật. Mã riêng cho Windows nằm trong `desktop/src/*` theo tham số `platform` để test được trên Mac (tên `.exe`, ICU thay cho `en_US.UTF-8`, không `unix_socket_directories`, khởi động PostgreSQL bằng `pg_ctl start -w` chứ không chạy `postgres.exe` trực tiếp, vì postgres.exe từ chối quyền quản trị ("Execution of PostgreSQL by a user with administrative permissions is not permitted") còn pg_ctl tự gỡ quyền đó; tắt bằng `pg_ctl stop`; **không dùng `execFile` cho `pg_ctl`/`initdb` trên Windows**: `pg_ctl start` truyền ống stdout/stderr cho `cmd.exe` và `postgres.exe`, chúng giữ ống suốt lúc máy chủ chạy nên `execFile` (chờ ống đóng) chờ mãi, app đứng ở "Starting TaskFlow" (lỗi người dùng gặp ở 1.0.1); `runLogged` ghi đầu ra vào `logs/pg_ctl.log` và chờ sự kiện `exit`, có giới hạn thời gian; `main.js` báo lỗi nếu khởi động quá 3 phút; trên Windows không có tiến trình con PostgreSQL của ta, `killNow` gọi `pg_ctl stop -m immediate`; `icacls` cấp quyền thư mục dữ liệu một lần (tệp `.access-granted`); `defaultUserData` chuyển dữ liệu sang `C:\\ProgramData\\TaskFlow` khi đường dẫn có chữ có dấu). Tín hiệu trên Windows (`child.kill`) kết thúc tiến trình ngay, không có tắt êm. Thêm điều gì riêng cho Windows thì thêm test với `platform: 'win32'`.
- Ứng dụng Mac: macOS mới gắn `com.apple.provenance` vào mọi tệp do build ghi (không gỡ được bằng `xattr`), và `codesign` tại chỗ báo "resource fork, Finder information, or similar detritus not allowed"; `desktop/scripts/build.sh` ký trên bản sao tạo bằng `ditto --noextattr --norsrc` rồi cài từ bản sao đó. Bản cũ ở `/Applications/TaskFlow.app` (nếu còn) không phải bản `build.sh --install` cập nhật; bản cài là `~/Applications/TaskFlow.app`.
- Frontend (kéo thả khối lịch): thẻ `<a href>` mặc định bị trình duyệt kéo như một liên kết và hủy sự kiện con trỏ, nên `BlockDragDirective` đặt `draggable="false"` và chặn `dragstart`; jsdom không tái hiện được, phải thử bằng trình duyệt thật. Animation CSS (`block-in`, `block--flash`) đè `transform` inline, nên khối đang kéo đặt `animation: none`. Cú click sau khi thả bị nuốt bằng listener `click` giai đoạn capture trên `window` (RouterLink luôn điều hướng, `preventDefault` ở listener của khối không chặn được). Kéo tính độ dời gồm cả phần vùng lịch đã cuộn. Thử trình duyệt thật khi Playwright MCP lỗi: dùng `playwright-core` trong `~/.npm/_npx/*/node_modules` với `executablePath` là Chromium ở `~/Library/Caches/ms-playwright/chromium-*/`; không có Docker thì chạy Postgres bằng `/opt/homebrew/opt/postgresql@16` (thư mục socket phải ngắn, `-k /tmp/...`).
- Frontend (lịch): âm lịch tính ở `shared/util/lunar.ts` (thuật toán Hồ Ngọc Đức, UTC+7; đổi múi giờ sẽ ra ngày khác Trung Quốc). Lưới tuần chỉ cuộn đến vị trí mở một lần cho mỗi tuần (`scrolledFor`); đừng để hiệu ứng cuộn theo dõi dữ liệu cột, nếu không sau mỗi lần kéo thả màn hình nhảy về chỗ cũ. Lúc kéo: `.is-dragging::after` phủ `--tf-scrim` (z 7) và khối kéo `.block.block--dragging` z 9; viết hai lớp vì `.block:hover` (z 4) có độ ưu tiên cao hơn một lớp và con trỏ luôn nằm trên khối. Hàng tên ngày ở tuần cao 3.75rem (khớp `WEEK_HEADER` = 60 trong `fit()`).
- Frontend (lịch): khối việc dùng `overflow: clip` (không phải `hidden`) để `.block__text` và các nút `position: sticky` bám mép trên vùng cuộn; `hidden` biến khối thành vùng cuộn riêng làm sticky vô hiệu. Biến `--sticky-top` đặt khoảng cách (tuần cộng thêm chiều cao hàng tên ngày).
- Frontend (nút trên khối lịch): nút ẩn phải `visibility: hidden` (trong suốt vẫn nhận chạm) và hover chỉ trong `@media (hover: hover)` (cảm ứng áp `:hover` dính lúc chạm, cú chạm rơi trúng nút vừa hiện). `RouterLink` luôn điều hướng khi bấm, `preventDefault` không chặn được; muốn chặn thì đặt `[routerLink]` là `null`. Kiểm cảm ứng bằng CDP: `Emulation.setEmulatedMedia` (hover none, pointer coarse) + `Emulation.setTouchEmulationEnabled` + `Input.dispatchTouchEvent`.
- Việc lặp lại: lưu việc lặp tạo sẵn mọi lần lặp đến ngày kết thúc (không giới hạn số lượng, ngày kết thúc tối đa 10 năm sau ngày bắt đầu); không có ngày kết thúc thì 12 việc (`TaskService.CreateFollowing`, `SeriesSize`); mọi việc trừ việc cuối chuỗi mang `RecurrenceSpawned = true`, việc cuối sinh tiếp khi hoàn thành. Test tích hợp tạo việc lặp qua API thì có 12 việc; muốn kiểm "hoàn thành sinh việc kế tiếp" phải hoàn thành việc cuối (hoặc seed trực tiếp). Lịch: chiều cao một giờ (`hourHeight` signal ở `ScheduleComponent`, mặc định 72px) tự co giãn theo cửa sổ qua `fitHourHeight` để 8 giờ (ngày) / 7 giờ (tuần) lấp đến đáy, đo từ dòng tóm tắt phía trên; truyền cho CSS qua `--hour-h`, chiều cao vùng cuộn tính từ biến đó, đừng ghi cứng px. Điện thoại (<1024px) và cửa sổ thấp giữ 72px. Trong jsdom không có bố cục nên giữ mặc định; test cần mock `getBoundingClientRect`.
- Việc lặp lại: `Recurrence` là owned type (5 cột `Recurrence*` nullable trên `Tasks`); hai việc không được dùng chung một thể hiện (EF báo lỗi lúc lưu), nên việc kế tiếp dùng `rule with { }`. Tính ngày kế tiếp ở Domain (`Recurrence.NextAfter/NextStartAfter`), sinh việc ở `TaskService.SpawnNext` khi chuyển sang Completed.
- Node: dùng `node@22` của Homebrew (đã `brew link --force node@22`, v22.23.5). Formula `node` 25 còn trong Cellar nhưng đã unlink và đang hỏng (thiếu libsimdjson sau khi Homebrew nâng simdjson); có thể `brew uninstall node` để dọn.
- EF/Npgsql: chỉ `ToLower()` (không phải `ToLowerInvariant()`) và `Contains(string)` được dịch sang SQL; analyzer CA1304/CA1311/CA1862 bị tắt cục bộ đúng một chỗ trong `TaskService.ApplyFilters` vì lý do này. Truy vấn LINQ chỉ lộ lỗi dịch khi chạy với provider thật, nên logic truy vấn phải được test trên Postgres thật.
- Npgsql từ chối `DateTimeOffset` có offset khác 0 làm tham số `timestamptz`: mọi giá trị thời gian từ client phải `ToUniversalTime()` trước khi vào truy vấn (Domain đã làm cho đường ghi; `ApplyFilters` làm cho đường lọc).
- Thứ tự `Guid` của .NET khác thứ tự `uuid` của PostgreSQL. Test cần thứ tự theo Id phải sắp theo chuỗi hex (`StringComparer.Ordinal`).
- Không đặt `[Produces("application/json")]` trên controller: nó ép lỗi binding thành `application/json` thay vì `application/problem+json`.
- Chạy kiểm thử đột biến (sửa code rồi khôi phục): phải cập nhật mtime của file đã khôi phục, nếu không MSBuild giữ binary cũ và kết quả sau đó sai.
- Gói `Microsoft.EntityFrameworkCore.Relational` được ghim tường minh cùng phiên bản EF Core trong Infrastructure (Npgsql chỉ kéo bản tối thiểu, gây lệch phiên bản ở API).

## 11. Frontend design (skill trong `.claude/skills/`)
- Trước khi viết UI, đọc `frontend-design` và `modern-web-design`. Lập **kế hoạch thiết kế** (palette 4–6 hex, typography, layout, nguyên tắc), tự phản biện so với mặc định "AI-generated" rồi mới code. Ghi kết quả vào `docs/ui-design/`.
- Tránh: nền kem + serif + màu đất nung; nền đen + một màu neon; lưới thẻ giống hệt nhau, một border-radius và một bóng cho tất cả; nhãn VIẾT HOA phía trên mọi tiêu đề; nhấn một từ trong heading; chuỗi `A · B · C`; `→` sau mọi link.
- Chất lượng tối thiểu: responsive, focus nhìn thấy, `prefers-reduced-motion`, tương phản đạt WCAG AA, skeleton cho loading, chuyển động chỉ khi có mục đích.
- Copy: góc nhìn người dùng, động từ rõ ràng ("Lưu thay đổi"), cùng một hành động giữ cùng một tên xuyên suốt (nút "Xóa" → toast "Đã xóa"), lỗi nêu rõ nguyên nhân và cách sửa, empty state mời hành động.
- Ngoại lệ: ví dụ trong skill dùng React/GSAP/Three.js — **chỉ lấy nguyên tắc**, triển khai bằng Angular + NG-ZORRO. `lottie-animations` ngoài stack, không dùng nếu chưa được duyệt.
- Tùy biến NG-ZORRO qua design token (theme), không ghi đè CSS tràn lan.

## 12. Quy tắc làm việc
1. Khảo sát repo/Git trước khi sửa. Không giả định có sẵn code.
2. Chia việc nhỏ, kiểm chứng được. Trước mỗi phase nêu mục tiêu + file dự kiến; sau mỗi task build + test.
3. Không đổi kiến trúc đã thống nhất; nếu cần, giải thích và xin xác nhận.
4. Không tạo abstraction/pattern/package không cần thiết.
5. **Không tự commit, push, tạo PR.** Không thêm git remote.
6. Không dùng multi-agent; làm tuần tự.
7. Không xóa/ghi đè file hiện có khi chưa kiểm tra.
8. Quyết định kỹ thuật quan trọng ghi vào `docs/architecture/`.
