'use strict';

const MESSAGES = {
  vi: {
    starting: 'Đang khởi động TaskFlow…',
    backingUp: 'Đang sao lưu dữ liệu…',
    restoring: 'Đang khôi phục dữ liệu…',
    startFailedTitle: 'TaskFlow không khởi động được',
    startFailedBody: 'Chi tiết đã được ghi vào nhật ký. Bạn có thể mở thư mục nhật ký để xem.',
    startTimedOut: 'TaskFlow khởi động quá 3 phút mà chưa xong. Hãy thoát rồi mở lại; nếu vẫn vậy, gửi các tệp trong thư mục nhật ký cho người hỗ trợ.',
    openLogs: 'Mở thư mục nhật ký',
    quit: 'Thoát',
    menuAbout: 'Về TaskFlow',
    menuHide: 'Ẩn TaskFlow',
    menuQuit: 'Thoát TaskFlow',
    menuFile: 'Tệp',
    menuBackup: 'Sao lưu dữ liệu…',
    menuRestore: 'Khôi phục từ bản sao lưu…',
    menuOpenData: 'Mở thư mục dữ liệu',
    menuOpenLogs: 'Mở thư mục nhật ký',
    menuEdit: 'Chỉnh sửa',
    menuView: 'Hiển thị',
    menuWindow: 'Cửa sổ',
    backupDone: 'Đã sao lưu',
    backupSaved: 'Bản sao lưu đã được lưu tại:',
    restoreConfirmTitle: 'Khôi phục dữ liệu?',
    restoreConfirmBody: 'Toàn bộ dữ liệu hiện tại sẽ được thay bằng bản sao lưu. Dữ liệu hiện tại được giữ lại cạnh đó (pgdata.before-restore-…) phòng khi bạn đổi ý.',
    restoreConfirmOk: 'Khôi phục',
    cancel: 'Hủy',
    restoreDone: 'Đã khôi phục dữ liệu',
    failed: 'Không thực hiện được',
    backupFilter: 'Bản sao lưu TaskFlow',
    trayOpen: 'Mở TaskFlow',
    trayQuit: 'Thoát TaskFlow',
    trayTooltip: 'TaskFlow vẫn chạy để nhắc việc',
  },
  en: {
    starting: 'Starting TaskFlow…',
    backingUp: 'Backing up your data…',
    restoring: 'Restoring your data…',
    startFailedTitle: 'TaskFlow could not start',
    startFailedBody: 'Details were written to the log. You can open the log folder to see them.',
    startTimedOut: 'TaskFlow has been starting for more than 3 minutes. Quit and open it again; if that keeps happening, send the files in the log folder to whoever supports you.',
    openLogs: 'Open log folder',
    quit: 'Quit',
    menuAbout: 'About TaskFlow',
    menuHide: 'Hide TaskFlow',
    menuQuit: 'Quit TaskFlow',
    menuFile: 'File',
    menuBackup: 'Back up data…',
    menuRestore: 'Restore from backup…',
    menuOpenData: 'Open data folder',
    menuOpenLogs: 'Open log folder',
    menuEdit: 'Edit',
    menuView: 'View',
    menuWindow: 'Window',
    backupDone: 'Backup complete',
    backupSaved: 'The backup was saved to:',
    restoreConfirmTitle: 'Restore data?',
    restoreConfirmBody: 'All current data will be replaced by the backup. The current data is kept next to it (pgdata.before-restore-…) in case you change your mind.',
    restoreConfirmOk: 'Restore',
    cancel: 'Cancel',
    restoreDone: 'Data restored',
    failed: 'That did not work',
    backupFilter: 'TaskFlow backup',
    trayOpen: 'Open TaskFlow',
    trayQuit: 'Quit TaskFlow',
    trayTooltip: 'TaskFlow keeps running to remind you',
  },
};

/** Vietnamese for Vietnamese systems, English for everything else (like the web app's first-visit rule). */
function languageFor(locale) {
  return String(locale ?? '').toLowerCase().startsWith('vi') ? 'vi' : 'en';
}

function translator(locale) {
  const table = MESSAGES[languageFor(locale)];
  return (key) => table[key] ?? MESSAGES.en[key] ?? key;
}

module.exports = { MESSAGES, languageFor, translator };
