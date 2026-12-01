(() => {
  const assert = (condition, message) => {
    if (!condition) throw new Error(`${location.pathname}: ${message}`);
  };
  const contains = (container, child) => {
    const outer = container.getBoundingClientRect();
    const inner = child.getBoundingClientRect();
    return inner.width > 0 && inner.height > 0 && inner.left >= outer.left - 1 &&
      inner.right <= outer.right + 1 && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
  };

  switch (location.pathname) {
    case '/admin/upload': {
      const controls = [...document.querySelectorAll('[data-slot=select-trigger], [data-slot=file-input-trigger], [data-slot=textarea]')];
      assert(controls.length >= 4 && controls.every((control) => getComputedStyle(control).height === '32px'),
        'Upload controls must use Small before text wraps');
      const popup = document.querySelector('[data-slot=select-content][data-open]');
      assert(popup, 'Open the storage selector before checking its options');
      const styles = getComputedStyle(popup);
      const inset = parseFloat(styles.paddingTop) + parseFloat(styles.borderTopWidth);
      const items = [...popup.querySelectorAll('[data-slot=select-item]')];
      assert(items.length > 0, 'Storage options are missing');
      assert(items.every((item) => getComputedStyle(item).minHeight === '32px'), 'Options must use Small');
      assert(items.every((item) =>
        parseFloat(getComputedStyle(item).borderTopLeftRadius) + inset === parseFloat(styles.borderTopLeftRadius)),
      'Option corners must follow the popup corners');
      break;
    }
    case '/admin/storage': {
      const buttons = [...document.querySelectorAll('[aria-label="存储类型"] button')];
      assert(buttons.length === 2, 'Both storage cards must render');
      assert(buttons.every((button) => [...button.children].every((child) => contains(button, child))),
        'Storage card titles and descriptions must fit inside their buttons');
      break;
    }
    case '/admin': {
      const headings = [...document.querySelectorAll('h2')].map((heading) => heading.textContent.trim());
      assert(!headings.includes('相册分布') && !headings.includes('标签分布'), 'Removed breakdown cards must not render');
      assert(['最近上传', '内容覆盖', '器材统计'].every((heading) => headings.includes(heading)), 'Other dashboard sections must remain');
      const buttons = [...document.querySelectorAll('button[aria-label^="在图片管理中查看"]')];
      assert(buttons.length > 1, 'Load dashboard fixtures with recent uploads');
      for (const button of buttons) {
        const [thumbnail, caption] = button.children;
        const photo = thumbnail.firstElementChild;
        const photoRect = photo.getBoundingClientRect();
        assert(contains(button, thumbnail) && contains(button, caption), 'Thumbnail and caption must fit inside the tile');
        assert(Math.abs(photoRect.width - button.getBoundingClientRect().width) <= 1, 'Thumbnail must fill its grid tile');
        assert(Math.abs(photoRect.width * 9 / 16 - photoRect.height) <= 1, 'Thumbnail must keep its 16:9 ratio');
      }
      break;
    }
    default:
      throw new Error('Open the upload, storage, or dashboard route');
  }
  return `${location.pathname}: Glass layout passed at ${innerWidth}px`;
})()
