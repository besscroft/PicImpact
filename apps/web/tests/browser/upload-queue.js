(async () => {
  const main = await (await fetch('/src/main.tsx')).text();
  const webModule = main.match(/import \{ render \} from "([^"]+)"/)[1];
  const { render, createComponent } = await import(webModule);
  const { UploadView } = await import('/src/views/UploadView.tsx');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2;
  canvas.getContext('2d').fillRect(0, 0, 2, 2);
  const image = await new Promise(resolve => canvas.toBlob(resolve));
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  let saveApi;
  let refreshes = 0;
  const album = { id: 'test', album_value: 'test', name: 'Test Album', detail: null, theme: '', show: 1, sort: 0, random_show: 0, license: null, image_sorting: 0, daily_weight: 0 };
  const dispose = render(() => createComponent(UploadView, {
    albums: [album], onChanged: async () => { refreshes++; }, registerSave: (api) => { saveApi = api; },
  }), host);
  const realFetch = window.fetch;
  const realXhr = window.XMLHttpRequest;
  const uploads = new Map();
  const updateProgress = new Map();
  const started = [];
  const confirms = new Map();
  let maxActive = 0;
  let capabilityCalls = 0;
  const response = (data) => Response.json(data);
  window.fetch = async (url, options) => {
    if (url === '/api/photos/uploads/capabilities') {
      capabilityCalls++;
      return response({ data: { r2: true } });
    }
    if (url === '/api/photos/uploads/authorize') {
      const { file } = JSON.parse(options.body);
      return response({ id: file.name, original: { url: `/test/${file.name}` } });
    }
    const confirm = /^\/api\/photos\/uploads\/(.+)\/confirm$/.exec(url);
    if (confirm) return new Promise(resolve => confirms.set(decodeURIComponent(confirm[1]), resolve));
    if (typeof url === 'string' && url.startsWith('/api/')) throw new Error(`Unexpected API: ${url}`);
    return realFetch(url, options);
  };
  window.XMLHttpRequest = class {
    upload = {};
    open(method, url) { this.url = url; }
    send(file) {
      if (this.url !== `/test/${file.name}` || uploads.has(file.name)) throw new Error(`Unexpected upload: ${this.url}`);
      started.push(file.name);
      updateProgress.set(file.name, (loaded) => {
        this.upload.onprogress({ lengthComputable: true, loaded, total: 2 });
      });
      uploads.set(file.name, (status) => {
        uploads.delete(file.name);
        updateProgress.delete(file.name);
        this.status = status;
        this.onload();
      });
      maxActive = Math.max(maxActive, uploads.size);
      updateProgress.get(file.name)(1);
    }
  };
  const equal = (actual, expected, label) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  };
  const until = async (predicate, label) => {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    throw new Error(`${label}; started: ${started.join(', ')}`);
  };
  const add = (...names) => {
    const data = new DataTransfer();
    for (const name of names) data.items.add(new File([image], name, { type: name === '7.png' ? '' : 'image/png' }));
    host.querySelector('[data-slot=file-input-dropzone]').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  };
  const row = (name) => [...host.querySelectorAll('[data-upload-thumbnail]')].find(element => element.querySelector('strong').textContent === name);
  function checkProgress(name, percent) {
    const card = row(name);
    const progress = card.querySelector('[role=progressbar]');
    const track = progress.querySelector('[data-slot=progress-track]');
    const indicator = track.querySelector('[data-slot=progress-indicator]');
    const cardBounds = card.getBoundingClientRect();
    const trackBounds = track.getBoundingClientRect();
    const controlBounds = card.querySelector('button').getBoundingClientRect();
    const fileSizeBounds = card.querySelector('strong').parentElement.nextElementSibling.getBoundingClientRect();
    equal(trackBounds.left > cardBounds.left + 1 && trackBounds.right < cardBounds.right - 1, true, 'progress track is inset horizontally');
    equal(Math.abs(trackBounds.left - fileSizeBounds.left) <= 1 && Math.abs(trackBounds.right - fileSizeBounds.right) <= 1, true, 'progress track aligns with the file information column');
    equal(trackBounds.top >= fileSizeBounds.bottom && trackBounds.bottom <= controlBounds.bottom + 1, true, 'progress track sits directly below the file size');
    equal(trackBounds.height, 4, 'progress track stays thin');
    equal(progress.getAttribute('aria-valuenow'), String(percent), 'progress exposes the reported value');
    equal(Math.round(indicator.getBoundingClientRect().width / trackBounds.width * 100), percent, 'indicator fills the reported percentage');
  }
  const selectAlbum = async () => {
    host.querySelectorAll('[data-slot=select-trigger]')[1].click();
    await until(() => host.querySelector('[role=option]'), 'album options open');
    host.querySelector('[role=option]').click();
  };
  try {
    const dropzone = host.querySelector('[data-slot=file-input-dropzone]');
    const column = dropzone.closest('[data-slot=file-input]').parentElement;
    equal(Math.round(dropzone.getBoundingClientRect().width), column.clientWidth, 'dropzone fills the upload column');
    await selectAlbum();
    await until(() => !host.querySelector('input[type=file]').disabled, 'album selected');
    add('1.png', '2.png', '3.png', '4.png', '5.png', '6.png');
    await until(() => started.length >= 3, 'three uploads start before any is released');
    equal(started, ['1.png', '2.png', '3.png'], 'initial start order and cap');
    equal(host.querySelectorAll('[role=progressbar]').length, 3, 'independent progress bars');
    equal(host.querySelectorAll('button [role=progressbar]').length, 0, 'progress is exposed outside selection buttons');
    checkProgress('1.png', 50);
    updateProgress.get('1.png')(2);
    await until(() => row('1.png').querySelector('[role=progressbar]').getAttribute('aria-valuenow') === '100', '100% progress is rendered while the response is pending');
    checkProgress('1.png', 100);
    equal(row('4.png').textContent.includes('待处理'), true, 'fourth file stays queued');
    equal(capabilityCalls, 1, 'capabilities shared across the batch');
    uploads.get('2.png')(200);
    await until(() => confirms.has('2.png') && uploads.has('4.png'), 'fourth starts while second is still saving');
    uploads.get('1.png')(500);
    await until(() => uploads.has('5.png'), 'fifth starts after a failed upload');
    equal(row('1.png').textContent.includes('失败'), true, 'error shown without stopping queue');
    add('7.png');
    await until(() => row('7.png'), 'file can join an active batch');
    uploads.get('3.png')(200);
    await until(() => uploads.has('6.png'), 'sixth starts before the first confirmation is released');
    uploads.get('4.png')(200);
    await until(() => uploads.has('7.png'), 'new file starts in queue order');
    [...row('1.png').querySelectorAll('button')].find(button => button.textContent === '重试').click();
    uploads.get('5.png')(200);
    await until(() => uploads.has('1.png'), 'retry uses the next free slot');
    equal(started, ['1.png', '2.png', '3.png', '4.png', '5.png', '6.png', '7.png', '1.png'], 'no duplicate starts except explicit retry');
    equal(maxActive, 3, 'maximum simultaneous uploads throughout');
    for (const complete of uploads.values()) complete(200);
    await until(() => host.querySelectorAll('[role=progressbar]').length === 0, 'remaining uploads finish');
    equal([...confirms.keys()], ['2.png'], 'automatic saves stay serialized');
    for (const name of ['2.png', '1.png', '3.png', '4.png', '5.png', '6.png', '7.png']) {
      await until(() => confirms.has(name), `${name} is automatically saved`);
      confirms.get(name)(response({}));
    }
    await until(() => refreshes === 1, 'one refresh after batch finishes');
    equal(host.querySelectorAll('[data-upload-thumbnail]').length, 0, 'successful batch clears all rows');
    add('single.png');
    await until(() => uploads.has('single.png'), 'single file starts');
    uploads.get('single.png')(200);
    await until(() => saveApi.ready(), 'single file becomes ready for manual save');
    equal(confirms.has('single.png'), false, 'single file is not automatically saved');
    const saving = saveApi.save();
    await until(() => confirms.has('single.png'), 'manual save starts');
    confirms.get('single.png')(response({}));
    await saving;
    equal(refreshes, 2, 'manual save refreshes the list');
    return { started, maxActive, batchSaved: 7, manualSave: true };
  } finally {
    dispose();
    window.fetch = realFetch;
    window.XMLHttpRequest = realXhr;
  }
})()
