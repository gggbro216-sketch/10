// Тест: кнопка "📁 Проект" и input для множественного выбора файлов присутствуют.
module.exports = {
  name: 'import: кнопка проекта и input на месте',
  steps: [
    'expect #btn-files',
    'click #btn-files',
    'expect #btn-import-project',
    'expect #import-project-files',
    'expect_js (() => { const el = document.getElementById("import-project-files"); return el && el.multiple === true; })()',
    'eval (() => { VFS.writeFile("docs/readme.md", "# hi"); return Object.keys(VFS._all()).includes("docs/readme.md"); })()',
    'expect_js Object.keys(VFS._all()).includes("docs/readme.md")'
  ]
};
