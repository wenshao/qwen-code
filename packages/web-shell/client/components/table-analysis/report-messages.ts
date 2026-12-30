/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */
import type { WebShellLanguage } from '../../i18n-language';

export const reportMessages = {
  en: {
    notice:
      'Snapshots are saved on this session’s server. After saving, edits save automatically.',
    title: 'Title',
    up: 'Move up',
    down: 'Move down',
    preview: 'Preview saved version',
    download: 'Download HTML',
    discard: 'Discard unsaved changes?',
    remove: 'Delete report?',
    conflict:
      'The server version changed. Your edits are still here. Copy them before reloading.',
    reload: 'Reload server version',
    failed: 'Request failed. Check permissions and limits.',
    limit:
      'Check titles and limits: 30 blocks, 4,000 characters per field, 5 MiB total.',
    available: 'Available',
    empty: 'Select text in a reply or add a snapshot from Table analysis.',
  },
  'zh-CN': {
    notice: '快照将保存在此会话所属的服务端。保存后，后续编辑会自动保存。',
    title: '标题',
    up: '上移',
    down: '下移',
    preview: '预览已保存版本',
    download: '下载 HTML',
    discard: '放弃未保存的更改？',
    remove: '删除报表？',
    conflict: '服务端版本已更新，本地编辑仍保留。请先复制再重新加载。',
    reload: '重新加载服务端版本',
    failed: '请求失败，请检查权限和容量限制。',
    limit: '请检查标题和限制：最多 30 块，每项 4,000 字，总计 5 MiB。',
    available: '可用',
    empty: '可在回复中选取文本，或从表格分析添加快照。',
  },
  'zh-TW': {
    notice: '快照將儲存在此工作階段的伺服器。儲存後，後續編輯會自動儲存。',
    title: '標題',
    up: '上移',
    down: '下移',
    preview: '預覽已儲存版本',
    download: '下載 HTML',
    discard: '捨棄未儲存的變更？',
    remove: '刪除報表？',
    conflict: '伺服器版本已更新，本機編輯仍保留。請先複製再重新載入。',
    reload: '重新載入伺服器版本',
    failed: '請求失敗，請檢查權限和容量限制。',
    limit: '請檢查標題和限制：最多 30 塊，每項 4,000 字，總計 5 MiB。',
    available: '可用',
    empty: '在回覆中選取文字，或從表格分析加入快照。',
  },
  ja: {
    notice:
      'スナップショットはセッションのサーバーに保存されます。保存後は自動保存されます。',
    title: 'タイトル',
    up: '上へ',
    down: '下へ',
    preview: '保存版をプレビュー',
    download: 'HTML をダウンロード',
    discard: '未保存の変更を破棄しますか？',
    remove: 'レポートを削除しますか？',
    conflict:
      'サーバー版が変更されました。再読み込み前に編集内容をコピーしてください。',
    reload: 'サーバー版を再読み込み',
    failed: '権限と上限を確認してください。',
    limit: 'タイトルと上限を確認：30 ブロック、各 4,000 文字、合計 5 MiB。',
    available: '利用可能',
    empty: '返信のテキストを選択するか、表の分析から追加してください。',
  },
  ru: {
    notice:
      'Снимки сохраняются на сервере сеанса. После сохранения правки сохраняются автоматически.',
    title: 'Заголовок',
    up: 'Выше',
    down: 'Ниже',
    preview: 'Просмотр сохранённой версии',
    download: 'Скачать HTML',
    discard: 'Отменить несохранённые изменения?',
    remove: 'Удалить отчёт?',
    conflict:
      'Версия на сервере изменилась. Скопируйте свои правки перед перезагрузкой.',
    reload: 'Загрузить с сервера',
    failed: 'Ошибка запроса. Проверьте права и лимиты.',
    limit:
      'Проверьте заголовки и лимиты: 30 блоков, 4000 символов на поле, всего 5 МиБ.',
    available: 'Доступно',
    empty: 'Выберите текст ответа или добавьте снимок из анализа таблицы.',
  },
  ar: {
    notice:
      'تُحفظ اللقطات على خادم الجلسة. بعد الحفظ تُحفظ التعديلات تلقائيًا.',
    title: 'العنوان',
    up: 'نقل لأعلى',
    down: 'نقل لأسفل',
    preview: 'معاينة النسخة المحفوظة',
    download: 'تنزيل HTML',
    discard: 'تجاهل التغييرات غير المحفوظة؟',
    remove: 'حذف التقرير؟',
    conflict: 'تغيرت نسخة الخادم. انسخ تعديلاتك قبل إعادة التحميل.',
    reload: 'إعادة تحميل نسخة الخادم',
    failed: 'فشل الطلب. تحقق من الأذونات والحدود.',
    limit:
      'تحقق من العناوين والحدود: 30 كتلة، 4000 حرف لكل حقل، 5 MiB إجمالاً.',
    available: 'المتاح',
    empty: 'حدد نصًا من الرد أو أضف لقطة من تحليل الجدول.',
  },
} satisfies Record<WebShellLanguage, Record<string, string>>;
