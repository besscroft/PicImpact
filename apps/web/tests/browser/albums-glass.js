(async () => {
  const equal = (actual, expected, label) => {
    if (actual !== expected) throw new Error(`${label}: expected ${expected}, got ${actual}`);
  };
  const until = async (find, label) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const result = find();
      if (result) return result;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(label);
  };
  const byText = (selector, text) =>
    [...document.querySelectorAll(selector)].find((element) => element.textContent.trim() === text);
  const workspace = await until(() => document.querySelector('[aria-label="相册管理"]'), '相册未加载');
  const shell = workspace.closest('.app-shell');
  equal(getComputedStyle(shell).backgroundColor, 'oklch(0.97 0.0029 264.54)', 'Glass 底色');
  const list = getComputedStyle(workspace.querySelector('[aria-label="相册列表"]'));
  const panel = getComputedStyle(workspace.querySelector('aside'));
  equal(list.backgroundColor, 'rgba(0, 0, 0, 0)', '描边列表为透明表面');
  equal(list.borderTopWidth, '1px', '列表细描边');
  equal(list.borderTopColor, 'oklch(0.9 0.003 264.51)', '列表边框颜色');
  equal(panel.backgroundColor, 'oklch(1 0 0 / 0.8)', '详情半透明白底');
  equal(panel.borderRadius, '16px', '详情圆角');
  equal(panel.borderTopWidth, '0px', '白底卡片无描边');
  const primary = getComputedStyle(byText('button', '新建相册'));
  equal(primary.height, '32px', '主按钮使用 Small');
  equal(primary.paddingInlineStart, '12px', '主按钮使用 Small 内边距');
  for (const slot of ['input-group', 'segmented-control']) {
    equal(getComputedStyle(workspace.querySelector(`[data-slot=${slot}]`)).height, '32px', `${slot} 使用 Small`);
  }
  equal(primary.backgroundColor, 'oklch(0.3 0.006 240)', '主按钮填色');
  equal(primary.borderRadius, '24px', '主按钮圆角');
  equal(primary.borderTopWidth, '0px', '主按钮无描边');
  equal(workspace.querySelector('input[type=search]').dataset.slot, 'input', '搜索使用 ui-sdk');
  equal(getComputedStyle(workspace.querySelector('[data-slot=input-group]')).borderTopColor, 'oklch(0 0 0 / 0.04)', '搜索框浅灰描边');
  const checkedSwitch = workspace.querySelector('[data-slot=switch][data-checked]');
  equal(getComputedStyle(checkedSwitch).width, '40px', 'Medium 开关轨道宽度');
  equal(getComputedStyle(checkedSwitch).height, '20px', 'Medium 开关轨道高度');
  const thumb = getComputedStyle(checkedSwitch.querySelector('[data-slot=switch-thumb]'));
  equal(thumb.width, '22px', 'Medium 开关滑块宽度');
  equal(thumb.height, '16px', 'Medium 开关滑块高度');
  equal(thumb.borderRadius, '8px', 'Medium 开关滑块圆角');
  workspace.querySelector('input[type=search]').focus();
  document.querySelector('button[data-slot=button].album-edit').click();
  const form = await until(() => workspace.querySelector('form'), '编辑表单未打开');
  const name = form.querySelector('[data-slot=input]');
  await until(() => document.activeElement === name, '编辑时焦点未进入名称字段');
  equal(getComputedStyle(name).borderRadius, '12px', '表单圆角');
  equal(form.querySelectorAll('select').length, 0, '没有原生下拉选择器');
  const sorting = form.querySelectorAll('[data-slot=select-trigger]')[1];
  equal(getComputedStyle(name).height, '32px', '文本输入使用 Small');
  equal(getComputedStyle(sorting).height, '32px', '选择框使用 Small');
  equal(getComputedStyle(form.querySelector('[data-slot=number-input-group]')).height, '32px', '数字输入使用 Small');
  sorting.click();
  const option = await until(() => byText('[role=option]', '拍摄时间 旧→新'), '排序选项未打开');
  option.click();
  await until(() => sorting.textContent.trim() === '拍摄时间 旧→新', '选择后未显示当前值');

  const originalFetch = window.fetch;
  const writes = [];
  let failDelete = true;
  window.fetch = (url, options) => {
    if (url === '/api/albums/test-album' || url === '/api/albums/test-album/show') {
      writes.push({ method: options.method, body: options.body && JSON.parse(options.body) });
      if (options.method === 'DELETE' && failDelete) return Promise.resolve(Response.json({}, { status: 500 }));
      return Promise.resolve(Response.json({}));
    }
    return originalFetch(url, options);
  };
  try {
    byText('button', '保存相册').click();
    await until(() => !workspace.querySelector('form'), '保存后未关闭编辑');
    await until(() => byText('[data-slot=toast-title]', '相册已保存'), '保存结果未通过 Toast 提示');
    equal(workspace.textContent.includes('相册已保存'), false, '保存结果不占用页面空间');
    equal(writes[0]?.method, 'PUT', '编辑请求');
    equal(writes[0]?.body.image_sorting, 4, '排序提交为数值');

    await until(() => byText('button', '删除相册'), '缺少删除入口');
    byText('button', '删除相册').click();
    const cancel = await until(() => byText('[role=alertdialog] button', '取消'), '删除确认未打开');
    await until(() => document.activeElement === cancel, '删除确认未聚焦取消');
    cancel.click();
    await until(() => document.activeElement === byText('button', '删除相册'), '取消删除后未恢复焦点');
    equal(writes.length, 1, '取消不发送删除请求');
    byText('button', '删除相册').click();
    (await until(() => byText('[role=alertdialog] button', '确认删除'), '缺少确认删除')).click();
    await until(() => byText('[data-slot=toast-title]', '删除失败'), '弹窗内的错误未通过 Toast 提示');
    equal(document.querySelector('[role=alertdialog]').textContent.includes('删除失败'), false, '弹窗不重复显示错误');
    failDelete = false;
    (await until(() => byText('[role=alertdialog] button:not(:disabled)', '确认删除'), '删除失败后无法重试')).click();
    await until(() => !document.querySelector('[role=alertdialog]'), '确认删除后弹层未关闭');
    await until(() => byText('[data-slot=toast-title]', '相册已删除'), '删除结果未通过 Toast 提示');
    equal(writes.filter((write) => write.method === 'DELETE').length, 2, '删除失败后可重试');

    workspace.querySelector('[data-slot=switch]').click();
    await until(() => byText('[data-slot=toast-title]', '相册已隐藏'), '可见性切换未通过 Toast 提示');
    equal(workspace.textContent.includes('相册已隐藏'), false, '可见性结果不占用页面空间');
    equal(document.documentElement.scrollWidth, innerWidth, '页面无横向溢出');
  } finally {
    window.fetch = originalFetch;
  }
  return 'albums: Glass preview styles, search, edit focus, select, save and delete verified';
})()
