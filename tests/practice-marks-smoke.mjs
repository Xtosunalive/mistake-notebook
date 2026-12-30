export async function openPracticePackage(app, pluginId) {
  const view = app.workspace.getLeavesOfType(pluginId)[0].view;
  const root = view.contentEl;
  const wait = async selector => {
    const started = Date.now();
    while (!document.querySelector(selector)) {
      if (Date.now() - started > 5000) throw new Error('重练包等待超时：' + selector);
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    return document.querySelector(selector);
  };
  view.library.scopeId = '';
  view.library.open();
  view.render();
  root.querySelector('[data-all]').click();
  root.querySelector('[data-practice-pack]').click();
  const create = await wait('.mn-confirm-modal [data-confirm]');
  create.click();
  create.click();
  const packs = await view.store.listPracticePackages();
  if (packs.length !== 1 || packs[0].items.length < 3) throw new Error('重练包数量错误');
  const [pack] = packs;
  const student = await app.vault.adapter.read(pack.studentPath);
  const answers = await app.vault.adapter.read(pack.answerPath);
  if (student.includes('**答案：**') || !answers.includes('**答案：**')) throw new Error('学生卷未隔离答案');
  for (const text of [student, answers]) {
    const numbers = text.match(/^### P[0-9]+/gm);
    if (numbers.length !== pack.items.length || numbers.some((number, index) => number !== '### P' + String(index + 1).padStart(2, '0'))) throw new Error('重练题号不连续');
  }
  const started = Date.now();
  while (document.querySelector('.mn-confirm-modal')) {
    if (Date.now() - started > 5000) throw new Error('生成重练包确认框未关闭');
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  root.querySelector('[data-paper-marks]').click();
  (await wait('.mn-practice-marks [data-pack]')).click();
  await wait('.mn-practice-marks .mn-practice-focus');
  return 'PASS';
}

export async function verifyPracticeMarks(app, pluginId) {
  const view = app.workspace.getLeavesOfType(pluginId)[0].view;
  const [pack] = await view.store.listPracticePackages();
  const initial = view.state.attempts.length;
  const modal = document.querySelector('.mn-practice-marks');
  const find = selector => modal.querySelector(selector);
  const click = selector => find(selector).click();
  const current = () => find('.mn-practice-focus h3')?.textContent;
  const key = (key, options = {}, target = document.activeElement) => target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
  const confirmation = selector => document.querySelector('.mn-confirm-modal ' + selector);
  const waitFor = async (check, message) => {
    const start = Date.now();
    while (!check()) {
      if (Date.now() - start > 5000) throw new Error(message);
      await new Promise(resolve => setTimeout(resolve, 60));
    }
  };
  const waitClosed = () => waitFor(() => !document.querySelector('.mn-confirm-modal'), '确认框未关闭');
  const cancel = async () => {
    confirmation('[data-cancel]').click();
    await waitClosed();
  };
  const canSave = () => !find('[data-save-marks]').disabled;
  if (current() !== 'P01' || canSave()) throw new Error('初始定位或提交状态错误');
  const originalWidth = modal.style.width;
  try {
    modal.style.width = '342px';
    for (const section of modal.querySelectorAll('.mn-app-modal-body,.mn-app-modal-foot,.mn-practice-queue')) {
      if (section.scrollWidth > section.clientWidth + 1) throw new Error('纸面回填窄屏横向溢出');
    }
  } finally {
    modal.style.width = originalWidth;
  }
  click('[data-filter=recorded]');
  if (current() || modal.querySelectorAll('.mn-empty').length !== 1) throw new Error('空筛选显示错误');
  click('.mn-empty [data-filter=all]');
  key('1', { repeat: true });
  key('2', { isComposing: true });
  key('3', { shiftKey: true });
  if (current() !== 'P01' || canSave()) throw new Error('恢复筛选或键盘保护失效');
  key('ArrowRight');
  key('2');
  if (current() !== 'P03' || !find('.mn-practice-summary').textContent.includes('对 1')) throw new Error('未按卷序跳至 P03');
  key('ArrowLeft');
  if (current() !== 'P02') throw new Error('向前切题失效');
  click('[data-filter=marked]');
  click('[data-clear-mark]');
  if (current() !== 'P02' || canSave()) throw new Error('清除后定位错误');
  click('[data-undo]');
  if (current() !== 'P02' || !canSave()) throw new Error('撤销清除失败');
  click('[data-undo]');
  if (canSave() || current() !== 'P02') throw new Error('撤销标记失败');
  key('3');
  if (canSave()) throw new Error('未做不能提交');
  click('[data-back]');
  key('1', {}, find('[data-pack]'));
  key('ArrowRight', {}, find('[data-pack]'));
  const search = find('[data-search]');
  key('2', {}, search);
  search.value = pack.studentPath.split('/').pop();
  search.dispatchEvent(new Event('input'));
  if (!find('.mn-practice-row')?.textContent.includes('未提交 1')) throw new Error('返回列表后键盘穿透或搜索丢失草稿');
  click('[data-pack]');
  if (current() !== 'P01' || canSave()) throw new Error('重新打开未定位待回填题');
  key('1');
  if (current() !== 'P03') throw new Error('未跳过已标未做的题');
  modal.mnModal.close();
  if (!confirmation('.mn-confirm-detail')?.textContent.includes('2 题未提交')) throw new Error('关闭未说明草稿范围');
  await cancel();
  if (!canSave()) throw new Error('取消关闭丢失草稿');
  click('[data-save-marks]');
  const detail = confirmation('.mn-confirm-detail').textContent;
  if (!detail.includes('未做 1 题') || !detail.includes('待回填 ' + (pack.items.length - 2) + ' 题')) throw new Error('确认回填范围不准确');
  await cancel();
  if (view.state.attempts.length !== initial || !canSave()) throw new Error('取消后入账或丢失输入');
  click('[data-save-marks]');
  const confirm = confirmation('[data-confirm]');
  confirm.click();
  confirm.click();
  await waitClosed();
  await view.store.load();
  const saved = view.state.attempts.at(-1);
  if (view.state.attempts.length !== initial + 1 || saved.practice_id !== pack.id || saved.qid !== pack.items[0].qid || saved.is_correct) throw new Error('纸面成绩未准确记账');
  const progress = find('.mn-practice-row').textContent;
  if (!progress.includes('已回填 1') || !progress.includes('待回填 ' + (pack.items.length - 1)) || progress.includes('未提交')) throw new Error('提交后列表进度未同步');
  click('[data-pack]');
  if (current() !== 'P02' || canSave() || !find('[data-undo]').disabled) throw new Error('未做未回到待回填或残留历史');
  click('[data-filter=recorded]');
  if (current() !== 'P01' || !find('.mn-practice-focus').textContent.includes('已回填：错') || !find('[data-lock]') || find('[data-mark]')) throw new Error('已回填未锁定');
  key('2');
  if (canSave()) throw new Error('已回填仍可快捷键改判');
  click('[data-filter=pending]');
  click('[data-mark=right]');
  if (!canSave()) throw new Error('未做不能补填');
  modal.mnModal.close();
  confirmation('[data-confirm]').click();
  await waitClosed();
  await waitFor(() => !modal.isConnected, '放弃标记后未关闭');
  if (view.state.attempts.length !== initial + 1) throw new Error('放弃草稿产生额外作答');
  await openPracticePackage(app, pluginId);
  const liveModal = document.querySelector('.mn-practice-marks');
  const studentFile = app.vault.getAbstractFileByPath(pack.studentPath);
  if (!studentFile) throw new Error('找不到生成的学生卷文件');
  const studentText = await app.vault.read(studentFile);
  await app.vault.delete(studentFile);
  await waitFor(() => !document.querySelector('.mn-practice-marks [data-pack]'), '删除学生卷后回填列表未刷新');
  if (liveModal.textContent.includes(pack.studentPath)) throw new Error('删除学生卷后仍显示回填卷');
  await app.vault.create(pack.studentPath, studentText);
  await waitFor(() => Boolean(document.querySelector('.mn-practice-marks [data-pack]')), '恢复学生卷后回填列表未恢复');
  liveModal.mnModal.close();
  return 'PASS';
}
