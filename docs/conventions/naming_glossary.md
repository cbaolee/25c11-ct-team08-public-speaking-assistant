# Bảng tên gọi chung (Naming Glossary)

Mục đích: chỉ Tường Vi và AI của Tường Vi gọi đúng một tên cho mỗi trang, popup, phần giao diện và module. Khi báo lỗi, giao việc hay viết PR, hãy dùng tên ở cột **Tên gọi**.

## 1. Màn hình chính

| Tên gọi           | Các phần bên trong |
| ----------------- | ------------------ |
| **Landing**       | **Landing Stage** (khung trên cùng, có **Mic Scene**: hình micro và ánh sáng động). Trong Landing Stage là **Intro** (tiêu đề, nút **Get Started** và **Log in**) hoặc **Auth Panel** (nút Back, 2 tab _Log in_ / _Sign up_, form, kèm **Signup Extra**: tên hiển thị, giới tính, tuổi, giọng; cuối form Sign up là **Signup Consent** (checkbox đồng ý ghi âm, bắt buộc, chưa tick thì nút Create account khoá); dưới ô mật khẩu ở form Log in là **Forgot Password Link**). Auth Panel còn 2 bước thay chỗ form: **Code Step** ("Check your email", nhập mã 6 số, nút **Change Email** "Wrong email? Change it" quay về form đăng ký giữ nguyên các ô; mở từ Log in thì là "Back to Log in") và **Reset Step** ("Reset password": nhập email, rồi mã + mật khẩu mới + nhập lại). Bên dưới: **Sample Card** (đoạn transcript mẫu đã tô màu và 3 số WPM / pause / pitch) và **How It Works** (3 bước đánh số). |
| **Top Bar**       | **Brand** (logo, bấm về Home), **Nav** (Home / Script / Practice / Schedule), **Guest Buttons** (Log in, Sign up khi chưa đăng nhập), **User Button** (avatar + tên, mở **User Menu**: Profile, Guide, Settings, Log out). Trên điện thoại (≤ 720px) Top Bar còn một hàng: **Nav Toggle** (nút ☰ `#navToggle`, thành ✕ khi mở) mở **Nav Drawer** (chính `#nav`, trượt từ trái dưới Top Bar, rộng vừa chữ dài nhất và cao vừa 4 nút, mục đang mở tô xanh) kèm **Nav Scrim** (lớp phủ mờ `#navScrim`); chọn một mục, bấm Nav Scrim hoặc Esc thì đóng (`nav_drawer.js`). Khi chưa đăng nhập ở màn ≤ 480px, Brand chỉ hiện logo |
| **Home**          | **Home Hero** (lời chào, **Home Summary**, **Home CTA** là nút Practice gợi ý, **Hero Mic** là micro 3D xoay, nút **Guide Hint** "Click here" mở Guide, nút **See More** cuộn xuống). **Today Panel** ("Today's practice", đọc từ API qua **Schedule Cache**; lúc đang tải hiện **Today Skeleton** (tiêu đề thật + 3 khối xám cỡ Practice Card, `todaySkeleton`); cần 63 ngày nên tải song song 2 đoạn; **Streak Chip** số tuần liên tiếp có buổi done, "x/y done", **Today Carousel** gồm các **Practice Card** của mọi buổi hôm nay (giờ, **Card Tag** Length và Category kiểu GitHub (`cardTags`; màu `--tag-length`, `--tag-category`, Any xám), **Script Line** nghiêng (`cardScriptLine`: Free choice script / Saved script: … / AI generated script; ghi chú không còn trên thẻ), "Closes in …" xanh hoặc đỏ / "Starts in …", nút Check in hoặc View result; bấm thẻ mở Day Drawer), tối đa 3 thẻ và một phần thẻ thứ 4, mũi tên `<` `>` hai bên (ẩn khi hết thẻ), mờ hai mép, **Week Dots** Thứ 2–CN, **Motivation Line**). **Home Empty** (dòng báo khi chưa có buổi tập). **Your progress** gồm **Latest Panel** (kết quả gần nhất) và **Weekly Card** (`#weeklyCard`, `weekly_card.js`, báo cáo tuần trước từ `GET /api/weekly-reports/latest`, ADR-023: khoảng thời gian và `basis` ("23 Nov – 29 Nov · last week" hoặc "Based on your last N sessions"), điểm trung bình kèm mũi tên so với báo cáo trước, **Score Bars** ("Scores by part": mỗi thành phần một thanh 0–100 là điểm trung bình báo cáo này, vạch đậm là báo cáo trước, kèm +/−), dòng **Went well**, dòng **Needs work**, **Practice next** (tối đa 3 việc, mỗi việc một nút chạy hành động như Nav Chip), **Plan for this week** (các ngày và giờ đề xuất, ngày đã qua bị gạch) với nút **Add to Schedule** (tạo các buổi còn ở phía trước qua API Schedule, xong thì thành "Added to your Schedule."), link **Past reports** mở popup **Past Reports**; chưa có báo cáo thì một dòng kèm **Weekly Empty Charts** (Score Chart và Activity Chart vẽ ngay trong Weekly Card, `#wkChScore`, `#wkChActivity`)). **History** (bảng các buổi tập, nút **Delete All**, link **View charts** cạnh tiêu đề mở **History Charts Dialog**). |
| **Script Studio** | Nút **New Chat** (góc trên, xoá cuộc trò chuyện hiện tại). **Chat Feed** (dòng đầu là **Chat Hint** "The assistant can make mistakes…", cuộn theo tin nhắn; trên điện thoại bấm vào chỗ trống trong feed thì thu gọn Composer; ở Turn 1 chỉ hiện **Generate Button** khi backend báo `can_generate` là true (**Turn 1 Generate**); từ Turn 2 trở đi mỗi bubble trả lời của Assistant giữ một **Generate Button** *"Generate now if you do not want to provide more information"*, đổi sang màu nhấn khi trợ lý báo đủ thông tin, kèm **Key Request Highlight** tô đậm các ý chính đang hỏi; khi đã sinh script đầu tiên thì các nút Generate tiền sinh được dọn bỏ), **Composer** (**Topic Select**, **Duration Select**, nút **Show my scripts** mở **Saved Scripts** (trên điện thoại chỉ còn icon tài liệu tròn, không xoay, xếp dọc ở cuối hàng Category / Duration: Report Flag ở trên, icon ở dưới; Category / Duration có nhãn ở trên, hai drop list cùng hàng; không hiện dòng giới hạn file), nút **Attach** đính PDF/MD/TXT, **File Chip** hiện tên file đã đính, ô nhập, nút **Send** (khi phiên đã có script thì đổi thành **Regenerate** ở cùng chỗ, icon mũi tên vòng kèm chữ trên desktop, chỉ icon ở màn hình hẹp: chữ trong ô nhập là feedback, ô trống thì viết bản mới; có **File Chip** thì gửi file vào chat trước rồi mới sinh lại; New chat thì về lại Send), nút **Composer Fold** thu gọn ô nhập dài), **Script Bubble** (thẻ file bấm vào để xem, các nút Practice (xanh) / Save / Copy / Download), **Script Title** (tên script do AI đặt, hiện trên thẻ file trong **Script Bubble**, ở đầu **Script Reader**, và là tên gợi ý trong **Script Name Dialog**), **Refusal Bubble** (khi yêu cầu bị chặn), **Typing Skeleton** (khung chờ hiển thị danh sách bước xử lý **Turn Steps** và thời gian ước tính có cộng đệm +10s **Turn ETA**) |
| **Practice**      | **Practice Steps** (thanh 3 bước: 1 chọn script, 2 ghi âm, 3 chấm). **Text Picker**, 3 tab: _Mine_ (**Mine List** bên trái là Saved Scripts, nút **Mine Fold** thu gọn danh sách; **Mine View** bên phải là nội dung script đang chọn, có **Edit Tools**), _Sample_ (nút lấy script mẫu), _Own_ (tự viết, có bộ đếm từ và nút Save script). Nút **Make a script** (sang Script Studio) và **Use this script**. Trên điện thoại: không có Make a script, Report Flag cùng hàng 3 tab; Mine Fold nằm bên trái hàng "x / 10 scripts saved" và Use this script; thu gọn thì Mine List trượt sang trái rồi Mine View trượt lên; chọn hoặc sửa một script thì tự thu gọn. Khi ghi âm có **Rec Float** (`#recFloat`: số giây, Pause, Stop; kéo sang cạnh nào của màn hình cũng được), câu đang tô đậm giữ ở khoảng 1/3 màn hình (`FOLLOW_AT`). **Script Check Banner** (khung đỏ trên Text Picker khi script bị chặn: danh sách câu có nội dung không an toàn, nhãn đỏ + câu lỗi trong “”, gộp lỗi lặp ×n, tối đa 5 dòng rồi **View more**, dòng tiến độ "x of y fixed", nút **Next issue** (F8) và **Edit script**; hoặc báo lỗi kiểm với nút Try again), **Script Check Marks** (gạch liền đỏ dưới câu không an toàn ngay trong văn bản, cả lúc xem và lúc sửa, mất khi người dùng sửa đúng chữ đó; ở Own là **Own Backdrop** sau textarea, ở Mine là CSS Custom Highlight), **Basic Check Notice** (khung amber ở đầu bước ghi âm khi chỉ kiểm được an toàn cơ bản). **Voice Input**, 2 tab: _Record_ (**Rec Timer**, **Level Meter**, nút Record / Pause / Discard) và _Upload_ (**Drop Zone**). **Speed Slider** (tốc độ tô chữ theo WPM). Nút **Evaluate**. **Script Sheet** (khung chữ để đọc, có tên và thông tin script ở trên). **Schedule Banner** (chỉ hiện khi vào bằng Check in: "Scheduled practice · 10 min (hoặc All day / Any length) · category · ghi chú", thêm "AI script (read only)" hoặc "Script: <tên>"). **Practice Other Text** (nút "Practice with another text" trên Script Check Banner, chỉ khi check in với script bị cổng #123 chặn: bỏ Source Lock, chuyển sang Write my own, giữ check-in). **Source Lock** (`setPracticeSourceLock`: khi check in với Saved script hoặc AI script, khoá tab nguồn và bước 1 trong lượt check-in đó). |
| **Schedule**      | (dữ liệu trên server, bảng `schedule_*` ở core `psc-main`, ADR-016; client giữ **Schedule Cache** `schedule_data.js` trong bộ nhớ, gọi API qua **Schedule API Client** `schedule_api.js`; **Schedule Error Banner** `#schError` có nút Try again khi mất mạng, 429 hoặc 503; **Zone Note** "Times shown in {tz}" khi múi của buổi khác múi trình duyệt) **Month Calendar** (nút mũi tên tháng trước / sau, nhãn tháng năm bấm mở **Month Picker** đổi nhanh tháng và năm bằng mũi tên lên / xuống, nút **Back to today** nằm trong Month Picker cạnh nút Go, tuần từ Thứ 2, **Day Cell** có số ngày cố định vị trí, hôm nay tô tròn màu nhấn, nút **Add Button** (+, góc ô, khi hover / focus, chỉ ngày từ hôm nay; ô có `sch-can-add` và lớp nền bên trong zoom 0.92→1) mở thẳng Practice Event Modal; **Month Chip** một dòng (icon trạng thái + giờ hoặc "All day"), số chip theo chiều cao ô (`chipsThatFit`), phần dư "+N more"; lưới vừa màn hình trên desktop), **Week View** (**View Switch** Month / Week: radiogroup có thumb trượt, đổi view bằng crossfade, quy đổi tuần/tháng bằng `weekForMonthView` / `monthForWeekView` (tháng khác → tuần chứa ngày 1; tuần khác → tháng chứa Thứ 5), `otherView`; nhớ trong `psa.schedule.view.v1.<user id>`; **Week Grid** 7 **Week Day Box** không trục giờ: Mon–Wed hàng trên, Thu–Sat hàng dưới, Sun cột thứ 4 cao hai hàng (mobile xếp dọc), mỗi ô có tiêu đề "Mon 23", **Week Item** (chip một dòng: giờ hoặc All day · Length · trạng thái) theo thứ tự, "+N more", Add Button và zoom như Month; **Wheel Navigation** lăn chuột trên lịch (desktop) lên = kỳ trước, xuống = kỳ sau, một bước mỗi cử chỉ `wheelStep` / `WHEEL_STEP`), **Legend** ở đầu lịch. **Session Colour** (9 màu `SCHEDULE_COLORS` từ token, mặc định lime `--event-lime` #84CC16; kiểu vẽ theo trạng thái `occurrenceStyle`: Active và Upcoming nền đầy đủ, Active thêm ring, Done nền `DONE_FILL_OPACITY` 0.5, Missed chỉ viền đứt `MISSED_BORDER_OPACITY` 0.6). Store `version: 3` (`migrateState`: `migrateV1` v1→v2, `migrateV2` v2→v3 đổi blue thành lime). Tạo buổi tập từ Day Drawer hoặc nút +. Trạng thái buổi tập: _upcoming_, _active_ (cửa sổ check-in `[start, min(start + 6 h, 24:00 của ngày đó))`, `CHECKIN_WINDOW_H`), _done_ (Evaluate xong, status ok, overall có giá trị, và lúc Check in nằm trong cửa sổ), _missed_. |
| **Report**        | **Report Header** (tiêu đề, ngày giờ, nút Practice again / ...). Trên điện thoại: **Report Phone Bar** (`.rep-mbar`, ghim dưới Top Bar: Back bên trái, Practice again bên phải), thứ tự Overview → Score Card → Transcript View, không có View history và Key Numbers; nút View details mở **Detail Page** (`#detailPage`, trượt từ phải: Back và nút ☰ **Detail TOC** ghim ở trên, rồi Key Numbers, Accuracy, Fluency and pacing, Clarity and intonation, Meaning match xếp dọc; `mobile_ui.js`). **Report State** (thay toàn bộ Report khi audio không đủ để chấm). **Overview** (điểm overall, **Overview Cards** của 4 thành phần, **Coach Bubble** nhận xét ngắn). **Transcript View** (từng từ được tô màu). **Player** (phát lại ghi âm). **Volume Chart**. Cột phải: **Key Numbers** (các số chính) và **Score Card** (**Score Summary**: điểm overall và 4 thành phần, bấm mở Component Detail). |
| **Profile**       | **Avatar Row** (avatar lớn, nút Change / Remove), **Profile Summary** (bảng thông tin cá nhân), **Baseline Row** (trạng thái baseline, nút **Record again** mở Baseline Recorder, nút **Listen** và trình phát giọng mẫu), nút **Edit info** mở Profile Modal |
| **Guide**         | Mở từ User Menu hoặc Guide Hint ở Home. **Guide TOC** (menu bên trái, chỉ mở và ẩn bằng cách bấm nút ba gạch (không mở khi rê chuột; bấm ra ngoài cũng ẩn); tự trượt ra 1 giây mỗi lần mở Guide, bấm nút trong lúc đó thì theo bấm của người dùng; đánh dấu mục đang xem): "How to use this app" (Home, Script, Practice, Schedule, Profile & Settings), "How we evaluate", Feedback. Mỗi phần có một **Feature Carousel** (slide là bản sao phần giao diện thật với dữ liệu mẫu, kèm ngón tay chỉ thao tác; chuyển slide bằng mũi tên hoặc phím ← →, không tự chạy khi bật reduced motion). Phần "How we evaluate" giải thích các điểm của Report. Cuối trang là **Feedback Form** ("From the team"). |

**Saved Scripts**: danh sách script người dùng đã lưu (tối đa `max_saved_scripts`), hiện "x / N", mỗi script là một thẻ file giống thẻ trong chat, có icon Edit và Delete. Có ở Practice (tab _Mine_) và Script Studio (Show my scripts, dạng menu thả xuống **Saved Menu**).

**Saved-script duplicate errors**: `script_duplicate_body` khi văn bản đã trùng; `script_duplicate_title` khi tên trùng không phân biệt hoa thường.

## 2. Popup (modal) và lớp phủ

| Tên gọi                | Chức năng |
| ---------------------- | --------- |
| **Profile Modal**      | Điền tên hiển thị, giới tính, tuổi, giọng |
| **Consent Modal**      | Hiện khi bấm một tính năng cần ghi âm (Record, Evaluate, Baseline Gate, Record again, Word Coach) mà tài khoản đang tắt ghi âm. Nút _Allow recording_ (lưu consent xong mới chạy tiếp tính năng) và _Not now_ |
| **Settings Modal**     | Mở từ User Menu. Màn đầu là **Settings List** (5 mục bên dưới, kèm **Email Reminders Switch** bật/tắt email nhắc tập của Schedule và **Weekly Report Email Switch** bật/tắt Weekly Report Email, mặc định tắt), chọn một mục thì trượt sang màn con (có nút Back): **Permissions** (bật/tắt ghi âm; tắt thì hiện cảnh báo practice và ghi âm bị khoá), **Audio Settings** (chọn mic, thử mic), **Reading Speed** (khoảng min/max của Speed Slider, bật tự chỉnh tốc độ), **Change Password** (mật khẩu hiện tại + mật khẩu mới; link **Forgot Current Password** "Forgot your current password?" gửi mã tới email và mở form nhập mã ngay trong màn này), **Delete Account** (nhập mật khẩu hiện tại để xác nhận) |
| **Safety Alert**       | Báo nội dung bị cấm |
| **Confirm Dialog**     | Xác nhận xoá hoặc thoát |
| **Script Name Dialog** | Nhập tên khi lưu script ở Practice → tab Own (chat và reader lưu luôn theo tên đang hiện) |
| **Script List Full**   | Báo danh sách script đã lưu đã đầy (chỉ có nút Close) |
| **Practice Event Modal** | (Schedule) Tạo hoặc sửa **practice event**: **Date Picker** và **Time Picker** (popover riêng của app, không dùng input gốc), **All Day Switch** (ẩn Time Picker; cửa sổ check-in cả ngày; nhắc 08:00 `ALL_DAY_REMINDER_HOUR`), **Length** (drop list Any length/5/10/15/20 min, `enhanceSelect`), **Category** (drop list Any category + 6 category của Template Store), **Script Field** (Free choice / Saved script / AI generated; AI cần Length và Category cụ thể), **Colour Picker** (9 ô màu, lime mặc định), ghi chú, **Repeat** (segmented None / Daily / Weekly / Custom, Custom có 7 nút Thứ 2–CN), **Ends** (No end / Until date / After N sessions, N 1–99 tính cả buổi đầu; lịch Until đánh dấu các ngày sẽ có buổi; "{n} sessions, last on …" từ `seriesSummary`). Dòng **Reminder** chỉ đọc: nhắc trước 30 phút (`REMINDER_LEAD_MIN`) hoặc 08:00 với All day. Chế độ sửa: **Schedule Lock** `canEditSchedule` (ngày, giờ, All day, lặp; khoá từ giờ nhắc `reminderAt`, kèm dòng "Date and time are locked once the reminder is sent.") và `canEditDetails` (nội dung khác và Delete; khoá từ giờ bắt đầu); nút **Delete**; event lặp thì áp dụng cho buổi này và các buổi sau, chuỗi "After N" nhận số buổi còn lại (`remainingCount`) |
| **Day Drawer**         | (Schedule) Panel nổi bên phải (không cao hết màn hình) mở khi bấm một ngày: danh sách buổi của ngày, mỗi buổi có trạng thái, nút **Check in** (khi đang mở cửa sổ), **Edit** (khi chưa tới giờ bắt đầu, `canEditDetails`), **View result** (buổi done, mở Report của lần luyện tập đó; không còn thì "Result not available"), **Reminder Line** (`reminderLine`: "Reminder will be sent at …", "Reminder sent at …", "Reminder not sent: too close to start", "Reminder not sent", "Reminders are off"). Ngày trống hiện chữ nghiêng mờ. Nút **New practice event** ở cuối panel với mọi ngày từ hôm nay trở đi |
| **Reminder Email**     | (Schedule) Email nhắc tập do app gửi (`src/app/schedule/mailer.py`, template `docs/email_templates/practice_reminder.*`), 30 phút trước buổi (All day: 08:00), tối đa 1 email mỗi buổi. Nút **Open practice** mở **Check-in Deep Link** `/?checkin=<event id>@<YYYY-MM-DD>` (`schedule_link.js`: giữ qua Log in và Baseline Gate, rồi mở Day Drawer của buổi đó, không vào Practice). Tắt bằng **Email Reminders Switch** ở Settings (`preferences.email_reminders`) |
| **History Charts Dialog** | (Home) Popup "Your charts" (`#historyCharts`) mở bằng link **View charts** cạnh tiêu đề History: 5 biểu đồ **Score Chart**, **Activity Chart** (phút luyện 14 ngày), **WPM Chart**, **Pitch Chart**, **Clarity Chart**, mỗi biểu đồ có View as table (khi Weekly Card đang hiện Weekly Empty Charts thì popup chỉ còn 3 biểu đồ sau); vẽ khi popup mở; trên điện thoại chiếm gần hết màn hình |
| **Past Reports**       | (Home) Popup "Past weekly reports" (`#pastReports`) mở từ link Past reports của Weekly Card: các tuần trước báo cáo mới nhất, mỗi tuần một dòng (khoảng thời gian, điểm) bấm mở ra xem, nút **Show older reports** tải thêm (`GET /api/weekly-reports?before=`). Link trong Weekly Report Email tới một tuần cũ cũng mở popup này |
| **Weekly Report Email** | Email báo cáo tuần do app gửi (`send_weekly_report` trong `src/app/schedule/mailer.py`, template `docs/email_templates/weekly_report.*`) khi job tạo báo cáo của tuần, chỉ khi bật **Weekly Report Email Switch** (`preferences.email_weekly_report`). Gồm điểm chính, went well, needs work, các việc nên luyện; nút **Open report** mở `/?weekly=<thứ 2 của tuần>` (`weekly_link.js`, giữ qua Log in như Check-in Deep Link) |
| **Generating Modal**   | (Schedule) Popup "Preparing your script" khi check in với AI script: tiến độ của job `/api/generate-script`, nút Cancel (huỷ poll, không cache, chưa bắt đầu check-in), Try again khi lỗi. Topic chọn ngẫu nhiên theo Category và Length (`pickTopic`); bản sinh lưu ở **AI Script Cache** `psa.schedule.ai.v1.<user id>` theo key buổi, dọn khi done, khi cửa sổ đóng, khi đăng xuất hoặc xoá tài khoản |
| **Script Reader**      | Xem nội dung script (bấm vào thẻ script trong chat hoặc trong Saved Scripts). Nút Edit sửa tên và nội dung ngay trong popup, nút Save, Close và nút **⋯** mở **Reader Menu** (Save script / Copy / Download / Practice) |
| **Evaluating Overlay** | Màn hình chờ chấm điểm, có nút Cancel |
| **Eval Dock**          | Thẻ nhỏ góc trên bên phải (dưới top bar) khi chấm điểm chạy nền: thanh tiến độ và số %. Trên điện thoại kéo sang cạnh nào cũng được; nút mũi tên **Dock Tuck** `#evDockHide` (hoặc kéo sát mép trái / phải) thu thành viên chỉ còn số %, bấm vào thì mở lại. Bấm vào thì thẻ rộng sang trái, hiện các bước đã/chưa chấm và nút Cancel. Khi job còn chờ trong hàng của server thì số % đổi thành **Queue Position** "Waiting · #n in line" (cả ở Evaluating Overlay; ADR-021) |
| **Error Dialog**       | Báo lỗi, có nút Retry |
| **Baseline Gate**      | Bắt ghi âm giọng mẫu trước khi dùng app (nút Log out hoặc bắt đầu ghi). Gửi lỗi vì mạng hoặc server thì giữ bản ghi và nút chính thành **Try again** (gửi lại đúng bản đó, cả sau F5) |
| **Baseline Recorder**  | Ghi lại giọng mẫu, mở từ Profile (nút Record again). Có **Try again** như Baseline Gate |
| **Component Detail**   | Giải thích chi tiết một thành phần điểm, 4 tab A / F / P / S |
| **Word Coach**         | Popup nhỏ mở khi bấm một từ sai, gần đúng hoặc thiếu trong Transcript View: nghe mẫu, nói lại từ hoặc câu đó và nhận kết quả (`word_coach.js`, `POST /api/practice/retry`) |
| **App Loader**         | Màn chờ toàn trang "Loading your practice…": sau khi đăng nhập đúng (rõ dần từ Busy Overlay) chỉ chờ profile, trang history đầu tiên và font; phần còn lại tải ngầm và hiện **Skeleton**. Khi tải lại trang (F5) có **Local Cache** của user thì chỉ hiện lúc đọc cache rồi vẽ Home ngay |
| **Busy Overlay**       | Lớp chờ có dòng chữ trạng thái, chỉ dùng khi phải chờ server trả lời mới làm tiếp được: đăng nhập, đăng ký và xác minh mã ("Logging in…"), gửi mã và đặt lại hoặc đổi mật khẩu, đổi hoặc xoá avatar, Use this script (kiểm tra an toàn), lưu script mới và sửa nội dung script (server kiểm duyệt trước), mở một Saved Script, nghe lại baseline, mở Report lần đầu. Xoá và đổi tên script, xoá session, sửa profile và cài đặt tốc độ đọc không dùng nữa (Optimistic UI, ADR-020) |
| **Toast**              | Thông báo ngắn tự ẩn ở góc màn hình. Cũng báo khi một thay đổi bị server từ chối và đã được hoàn tác ("Could not save your change, so it was undone.") |
| **Report Modal**       | Popup "Report a problem" mở từ Report Flag. Dưới dòng giới thiệu là **Ask Assistant Link** (`#fbAskNote` + nút "Ask the assistant" `#fbAskBtn`, chỉ khi đã đăng nhập, ẩn khi mở từ Help Panel): lời nhắc và câu hỏi đổi theo chỗ bấm Report Flag (`ASK_TOPICS` trong `feedback_form.js`, chữ ở `feedback.ask.<key>`), ví dụ Composer → "Don't know how to make a script?" và câu "How do I make a script?"; bấm thì đóng popup, mở Help Panel giữ nguyên chat trước đó và điền sẵn câu hỏi (không gửi). Chứa **Feedback Form** (ô nhập tối đa `message_max_chars`, bộ đếm `x / N`, dòng "Sent with" ghi màn hoặc popup đang mở và phiên bản app (ẩn trên điện thoại), ô tick đính kèm `session_id` (từ Report) hoặc tên script (từ Script Reader), mặc định không tick). Gửi chỉ khoá nút Send kèm spinner, xong thì đóng và hiện Toast; quá giới hạn gửi thì báo còn bao nhiêu giây; lỗi hoặc hết giờ thì nút đổi thành Try again và giữ chữ đã nhập. Report gửi tới `POST /api/feedback`, server đăng lên kênh Discord của nhóm (ADR-022) kèm "Sent with" (`context.where`); quá giới hạn của server thì báo số giây server trả về; Discord lỗi hoặc chưa cấu hình (`feedback_unavailable`, `feedback_unconfigured`) dùng chung thông báo "Could not send", Discord quá giờ (`feedback_timeout`) dùng thông báo hết giờ |
| **Report Flag**        | Nút cờ nhỏ "Report a problem" ở góc các khung (Home, Report, Component Detail, Profile, Settings, Script Bubble), trên History, Text Picker, Voice Input, Composer, Saved Menu, Script Reader, Schedule, Day Drawer và Practice Event Modal; mở Report Modal với "Sent with" là tên khung đó |
| **Skeleton**           | Khung xám nhấp nháy giữ chỗ cho phần đang tải ngầm (baseline ở Profile, danh sách Saved Scripts) |
| **Write Queue Notice** | Viên nhỏ góc dưới bên trái "Saving… n more waiting" khi có hơn `max_parallel_writes` lệnh ghi cùng lúc (`write_queue.js`) |
| **Conflict Dialog**    | Confirm Dialog "Changed somewhere else" khi server trả 409 `version_conflict`: nút **Keep mine** (gửi lại bản của mình) và **Keep the other one** (`chooseVersion` trong `sync.js`) |
| **Pending Recording Dialog** | Confirm Dialog "A recording was not scored" sau đăng nhập hoặc F5 khi còn bản ghi Evaluate chưa gửi được: **Send again** / **Delete it** |
| **Local Cache**        | IndexedDB `psa-cache` theo user (`local_cache.js`): dữ liệu Home (cả báo cáo tuần mới nhất), chi tiết Report, **Outbox** (lệnh ghi chưa có trả lời, `outbox.js`), bản ghi chưa upload. Dọn khi đăng xuất hoặc xoá tài khoản |
| **Tooltip**            | Chú thích nhỏ hiện giá trị khi rê chuột lên biểu đồ |
| **Help Bubble**        | Nút tròn có logo (`#helpBubble`, `help_bubble.js`), hiện ở mọi màn hình sau khi đăng nhập (không có ở Landing). Kéo được bằng chuột hoặc ngón tay, thả ra thì dính vào cạnh gần nhất như Rec Float; vị trí lưu ở `psa.helpBubble.v1.<user id>`. Ẩn khi đang ghi âm, khi có Evaluating Overlay, App Loader hoặc Busy Overlay; tự né Rec Float, Eval Dock và Write Queue Notice. Bấm thì mở hoặc đóng Help Panel |
| **Help Panel**         | Khung chat của Help Assistant (`#helpPanel`, `help_panel.js`): mở cạnh Help Bubble trên máy tính, toàn màn hình trên điện thoại. Gồm **Help Feed** (các tin nhắn; câu trả lời có **Nav Chip** là nút điều hướng như "Open Script Studio", lấy từ `HELP_ACTIONS` trong `help_actions.js`), **Help Starters** (3 câu hỏi gợi ý khi chat trống), **Help Composer** (ô nhập, Enter để gửi, tối đa `message_max_chars`), **Quota Line** ("x / 30 messages left today") và nút New chat. Lịch sử chat chỉ nằm trong bộ nhớ của tab. Câu ngoài phạm vi nhận **Out Of Scope Reply** cố định; hết lượt trong ngày hoặc LLM lỗi thì nhận **Fallback Answer** (câu trả lời có sẵn của mục Help KB khớp nhất) |

## 3. Mã lỗi tài khoản

| Mã lỗi                  | Khi nào |
| ----------------------- | ------- |
| `consent_required`      | 422: đăng ký (hoặc form gửi kèm mã) không đồng ý ghi âm. 403: route ghi âm khi tài khoản đang tắt ghi âm |
| `otp_invalid`, `otp_expired` | Mã đăng ký hoặc mã đặt lại mật khẩu sai, hết hạn |
| `weak_password`         | Mật khẩu mới dưới 8 ký tự |
| `rate_limited`          | Quá số lần gửi mã, thử mã, nhập mật khẩu hiện tại |
| `invalid_refresh_token` | Không còn phiên (cookie `psa_refresh` thiếu, hết hạn hoặc đã dùng) |
| `origin_mismatch`       | Request refresh/logout đến từ site khác |
| `wrong_password`        | Sai mật khẩu hiện tại (đổi mật khẩu, xoá tài khoản) |

## 3.1. Mã lỗi Schedule

| Mã lỗi                  | Khi nào |
| ----------------------- | ------- |
| `schedule_limit`        | 409: quá số event tối đa của user |
| `schedule_locked`       | 403: sửa ngày, giờ, all-day hoặc recurrence sau thời điểm nhắc |
| `details_locked`        | 403: sửa chi tiết hoặc xoá sau giờ bắt đầu |
| `window_closed`         | 409: check-in sau cửa sổ cho phép |
| `not_started`           | 409: check-in trước giờ bắt đầu |
| `not_checked_in`        | 409: complete session chưa có check-in |
| `session_not_scorable`  | 422: session không `ok`, không có `overall`, hoặc được tạo trước check-in |
| `session_not_found`     | 404: session không tồn tại hoặc không thuộc user |

## 4. Backend

| Tên gọi               | Mô tả                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------- |
| **Evaluate Pipeline** | Chấm điểm một bài nói: probe → decode → VAD → STT → align → scoring                     |
| **Baseline Pipeline** | Phân tích giọng mẫu: probe → decode → VAD → pause profile + F0                          |
| **Script Pipeline**   | Sinh script: parser → sanitizer → **Guard** → **Template Matcher** → template engine hoặc generator |
| **Template Matcher**  | Dò kho template (`template_store.py`), chọn bài phù hợp trước khi phải gọi LLM           |
| **Guard**             | Chặn prompt injection và nội dung độc hại: Layer 1 regex, Layer 2 Llama Guard tuỳ chọn (`moderation.py`) |
| **Gibberish Guard**   | Chặn tin nhắn rác (lặp chữ, gõ loạn phím, chỉ dấu câu) ở script chat và sinh script; mã lỗi `gibberish_input`; module `input_guard.py` |
| **Category Guard**    | Chặn prompt hoặc file lệch rõ so với category đã chọn (embedding, Groq cho vùng xám, lỗi thì cho qua); mã lỗi `category_mismatch`; module `category_guard.py` |
| **Turn 1 Generate**   | Cho tạo script ngay ở lượt đầu khi ngữ cảnh đã đủ (`can_generate`); backend ở `/api/script-chat/select-topic`; web hiện Generate Button ở Turn 1 khi `can_generate` là true |
| **Template Corpus**   | Kho bài mẫu: 6 chủ đề, mỗi chủ đề khoảng 100 bài                                        |
| **Script Check**      | Kiểm script khi bấm Use this script (ADR-018): `ScriptValidator` trong `script_validation.py`, route `POST /api/scripts/validate`. Gồm Layer 1 regex theo câu, Layer 2 **OpenAI Moderation** rồi **Llama Guard** dự phòng (Language Check đã bỏ ngày 30/11). Kết quả `pass` / `pass_basic` (fail-open, chỉ kiểm cơ bản) / `blocked`. Lỗi của route: 503 `script_validation_unavailable`, 429 `rate_limited` |
| **Script Check Cache** | `ValidationCache`: LRU + TTL trong bộ nhớ server, khoá theo hash của đúng chuỗi script + phiên bản luật + model; không lưu kết quả `pass_basic` |
| **Help KB**           | Kho câu trả lời có sẵn của Help Assistant ở `docs/help_kb/*.md`, mỗi file một câu hỏi (frontmatter `id`, `questions`, `actions`, `screens`, `context`), tên nút viết bằng i18n key `{{t:group.key}}`. Server nhúng bằng MiniLM lúc khởi động để kiểm phạm vi và tìm câu trả lời (`src/app/help/`, ADR-024) |
| **Weekly Report**     | Báo cáo tuần (ADR-023, `src/app/weekly/`): pg_cron (`0017`) gọi `POST /internal/weekly-reports/run` mỗi 10 phút vào Thứ 2 và Thứ 3; mỗi lần tối đa `batch_size` người chưa có báo cáo của tuần đầy đủ gần nhất theo múi giờ của họ (`preferences.timezone`). Số liệu tính bằng code (`stats.py`), lời do Cerebras viết rồi server kiểm (`narrative.py`, lỗi thì câu mẫu, `source = 'rule'`), lịch đề xuất bằng luật (`plan.py`). Bảng `weekly_reports` ở core, một dòng mỗi người mỗi tuần |

---

### Nhóm việc 1.4: Việc vặt và sửa lỗi

**Người làm:** chia đều, ưu tiên ai rảnh trước.

**Chủ đề và dữ liệu**

- Đổi `TEXT.topics` (politics, current_affairs, arts, charity) thành 6 chủ đề thật: Cinematography, Gender Studies, Information Technology, Learning Experiences, Sports, Wildlife.
- Sửa theo: `PREFILL.topics`, `SCRIPTS`, chip chủ đề ở Signup Extra và Profile Modal, dropdown topic trong Composer. Tốt nhất thêm `GET /api/topics` đọc từ `data/templates/`.

**Tắt chế độ demo**

- `SEED_SAMPLE_DATA`, `ALWAYS_ASK_BASELINE`, `PREFILL_ONBOARDING`, `?sim=1` cùng `simulate()` và `LEVELS`, dropdown `demoScenario`, nhãn "Sample data / Demo only".

**Lỗi backend**

- Path traversal: upload dùng `audio.filename` làm đường dẫn. Chỉ lấy đuôi file, đặt tên cố định.
- Chưa chặn dung lượng khi đang ghi file (100 MB chỉ kiểm tra sau khi ghi xong).
- STT gọi Deepgram/Gladia không có `timeout`.
- Gladia lỗi thì trả 500 không có thông báo; cần mã lỗi `stt_unavailable`.
- Endpoint `async` chạy việc nặng làm chặn server; đổi sang `def` thường hoặc `run_in_threadpool`.
- Validate `script` ở `/api/evaluate` (rỗng, quá dài) và độ dài audio ở `/api/baseline`.
- Server không báo khi thiếu API key lúc khởi động.

**Repo và tài liệu**

- README: sửa cách cài (`uv sync` / `pip install -e .`), STT là Deepgram/Gladia chứ không phải Groq Whisper, điền Usage / Team / License.
- `.env.example`: bỏ `GROQ_STT_MODEL`, ghi rõ biến nào bắt buộc.
- Xoá `demo_ui_static.html` (trùng lặp) hoặc ghi rõ công dụng.
- Sửa comment lỗi encoding trong `config.py`, xoá `[cite: 1]` trong `main.py`.
- Xoá `__pycache__` và `*.egg-info` khỏi repo.
- Thông báo trên UI ("PDF up to 25 MB, 3,000 words") phải khớp backend (backend còn giới hạn 10 trang).
- Test thật đoạn "UNTESTED trick" về thời lượng file webm (`demo_ui.html` khoảng dòng 3301).
- CI: chạy thêm test JS trong `tests/web/`.

---

## Phần 3. Phiên 2: sau tuần này

**Kết quả cần đạt cuối phiên:** người không rành chỉ số vẫn hiểu kết quả và biết cách cải thiện; nhóm có tài liệu kiến trúc và số liệu tối ưu để trình bày.

### Nhóm việc 2.1: Refactor UI

- Tách `demo_ui.html` (khoảng 3.600 dòng) thành các file HTML, CSS, JS và i18n riêng.
- Xem lại luồng người dùng từ Landing → Script Studio → Practice → Report, bớt bước thừa.
- Thông báo lỗi dễ hiểu, gắn với mã lỗi từ backend.
- **Sửa User Menu** thành 3 mục: **Profile**, **Settings**, **Log out**.
  - Bấm **Settings** mở **Settings Modal**, màn đầu tiên là danh sách 4 lựa chọn: **Permissions**, **Audio**, **Change password**, **Delete account**.
  - Chọn một mục thì nội dung trượt sang màn của mục đó **ngay trong cùng khung popup** (khung giữ nguyên kích thước và vị trí). Có nút **Back** để trượt về danh sách Settings.
  - Gộp các popup riêng hiện có (Permissions, Audio Settings, Password Modal) vào Settings Modal; thêm màn **Delete account** (có bước xác nhận, gọi API xoá tài khoản của nhóm việc 1.3).
  - Hiệu ứng chuyển màn tôn trọng cài đặt giảm chuyển động của hệ điều hành (`prefers-reduced-motion`).

### Nhóm việc 2.2: Guide

- **Tầng 1, "Cách dùng":** hướng dẫn từng bước cho từng màn hình.
- **Tầng 2, "Hiểu điểm số":** giải thích Accuracy, Fluency (WPM, hesitation, filler), Pronunciation (clarity, pitch), Semantic, kèm công thức và nguồn tham khảo.
- Mỗi chỉ số trong Report có nút "?" dẫn đúng mục trong Guide. Component Detail (`mPart`) đã làm được một phần.

### Nhóm việc 2.3: Coach Notes (LLM nhận xét)

- Chỉ gửi **JSON kết quả** cho LLM (số liệu, từ sai, pause, filler). Không gửi audio hay thông tin cá nhân.
- LLM trả JSON có cấu trúc: 3 điểm tốt, 3 điểm cần cải thiện, 1 bài tập gợi ý. Temperature thấp.
- Lưu vào bảng `coach_notes`, xem lại không phải gọi LLM lần nữa.
- LLM lỗi thì dùng nhận xét theo luật (dựa trên `warnings` đã có).

### Nhóm việc 2.4: Feedback

- **Feedback Form** ở cuối Guide ("From the team") và **Report Modal** mở từ **Report Flag** trên các màn và popup; hai chỗ dùng chung `modals/feedback_form.js`.
- Form tự ghi "Sent with" (màn hoặc popup đang mở, phiên bản app); người dùng có thể tick đính kèm `session_id` (từ Report) hoặc tên script (từ Script Reader), mặc định không tick.
- Report được dựng và giới hạn ngay trên trình duyệt (`feedback.js`: `[feedback]` trong `app_constants.toml`, đếm trong localStorage theo `user_id`), rồi gửi thẳng cho team qua `deliverToTeam` (`feedback_delivery.js`, do Backend viết). Không qua server của app, không lưu DB.

### Nhóm việc 2.5: Tối ưu hệ thống

- **Xử lý bất đồng bộ cho Evaluate:** `POST` trả `job_id`, client hỏi lại `GET /api/jobs/{id}`. Giao diện đã có sẵn kịch bản "queue".
- Nạp các model (VAD, sentence-transformers) một lần lúc khởi động.
- Cache: kết quả Template Matcher, Coach Notes.
- Đo và ghi số liệu: thời gian từng bước của Evaluate Pipeline, tỉ lệ khớp template, số lần gọi LLM và STT. Lưu vào một bảng trong PostgreSQL để thống kê, thay cho file log của phiên 1.

### Nhóm việc 2.6: Tập trung hằng số vào một file

**Thời điểm:** làm sau khi các nhánh của phiên 1 (gồm nhánh db-storage) đã merge vào `develop`, thành một issue riêng cho cả nhóm, chốt với Tech Lead trước. Làm sớm hơn sẽ đụng code của mọi nhóm và gây xung đột.

**Mục tiêu:** các giá trị nhóm muốn chỉnh nhanh (ví dụ số phiên giữ đầy đủ đang là 10, muốn thử 5 hoặc 20) nằm ở **một file duy nhất ở thư mục gốc repo**, không phải dò code để sửa rời rạc.

- File đề xuất: `app_constants.toml` ở thư mục gốc. Chia mục theo lĩnh vực (`[storage]`, `[audio]`, `[script]`, `[web]`...), mỗi hằng số có comment giải thích tác dụng và đơn vị.

  ```toml
  [storage]
  # Number of newest sessions kept with full result, audio and charts
  retention_full_sessions = 10
  # Lifetime of signed audio URLs (seconds)
  signed_url_ttl_s = 600

  [audio]
  # Pauses shorter than this are ignored (seconds)
  min_pause_s = 0.35
  ```

- **Cách các loại file đọc:**
  - Python: đọc bằng `tomllib` (có sẵn trong Python 3.12). `Settings` trong `src/app/config.py` lấy giá trị mặc định từ file này; `.env` vẫn ghi đè được (thứ tự ưu tiên: `.env` > file hằng số).
  - JavaScript trên trình duyệt: không đọc file trực tiếp; backend trả các giá trị UI cần qua một endpoint (ví dụ `GET /api/config`) hoặc chèn vào template.
  - Test: vẫn override như hiện tại (`monkeypatch.setattr(settings, ...)`).
- **Thứ được đưa vào:** giá trị muốn chỉnh nhanh, ví dụ số phiên giữ đầy đủ, TTL signed URL, bitrate Opus, `MIN_PAUSE_S`, `max_audio_seconds`, giới hạn phân trang.
- **Thứ không đưa vào:**
  - Bí mật và giá trị theo môi trường (`SUPABASE_SERVICE_KEY`, `GROQ_API_KEY`, `APP_ENV`): vẫn ở `.env`, vì file hằng số được commit.
  - Hợp đồng đã cố định (`schema_version`, các `check` trong SQL như `duration_min in (5,10,15,20)`): SQL không đọc được file ngoài, đổi phải viết migration mới. Chỉ ghi chú trong file để mọi người biết.
  - Hằng số chỉ dùng nội bộ một hàm: để nguyên trong code, tránh file phình thành nơi chứa mọi thứ.
- Bước đầu: quét toàn repo, liệt kê các hằng số đang rải rác và đề xuất cách chia mục để nhóm duyệt.

### Nhóm việc 2.7: Tài liệu kiến trúc và báo cáo

- Viết `architecture.md`: sơ đồ tổng thể, ERD, sequence diagram cho 3 luồng chính (sinh script, chấm điểm, đăng nhập).
- Ghi lại các quyết định thiết kế (ADR): template trước LLM, server giữ baseline, fallback STT/LLM, kiến trúc 3 tầng.
- Bảng nguồn tham khảo cho các kỹ thuật và API dùng từ bên ngoài.
- Hướng dẫn chạy demo: chạy server trên một máy, mở trình duyệt ngay trên máy đó (`localhost:8000`). Trình duyệt chỉ cho dùng micro trên localhost hoặc HTTPS. Máy demo cần Internet (gọi Supabase, STT, LLM) và project Supabase phải đang chạy, không bị pause.
