import { DATASET_PAGE_SIZE } from './city-data.mjs';

const portal = 'https://data.melbourne.vic.gov.au/explore/dataset/';
const number = new Intl.NumberFormat('en-AU');

function element(type, text, className) {
  const node = document.createElement(type);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, callback, className) {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', callback);
  return node;
}

function external(text, url) {
  const node = element('a', text);
  node.href = url;
  node.target = '_blank';
  node.rel = 'noreferrer';
  return node;
}

function fact(list, key, value) {
  if (value == null || value === '') return;
  const row = element('div', null, 'fact');
  row.append(element('dt', key), element('dd', String(value)));
  list.append(row);
}

export function drawDatasetDirectory(list, datasets, terms, select) {
  const matching = datasets.filter(dataset => terms.every(term => `${dataset.title} ${dataset.id} ${dataset.theme} ${dataset.keywords}`.toLowerCase().includes(term)));
  list.replaceChildren();
  if (!matching.length) {
    list.append(element('p', datasets.length ? 'No datasets match your search.' : 'Loading City datasets…', 'empty'));
    return;
  }
  const summary = element('p', `${number.format(matching.length)} ${matching.length === 1 ? 'dataset' : 'datasets'}`, 'directory-summary');
  list.append(summary);
  function append(start) {
    for (const dataset of matching.slice(start, start + 40)) {
      const row = button(dataset.title, event => select(dataset, event.currentTarget), 'directory-row');
      const meta = [dataset.layers.length ? 'Map available' : dataset.hasRecords ? `${number.format(dataset.count)} records` : 'Source files', dataset.theme].filter(Boolean);
      row.append(element('span', meta.join(' · '), 'layer-status'));
      list.append(row);
    }
    if (matching.length > start + 40) {
      const more = button('Show more datasets', () => {
        more.remove();
        const previous = list.lastElementChild;
        append(start + 40);
        previous.nextElementSibling?.focus();
      }, 'record-control directory-more');
      list.append(more);
    }
  }
  append(0);
}

function showRecords(container, dataset, city) {
  let offset = 0;
  let search = '';
  let request;
  const records = element('div', null, 'directory-records');
  const status = element('p', 'Loading records…');
  status.setAttribute('role', 'status');
  const previous = button('Previous', () => { offset = Math.max(0, offset - DATASET_PAGE_SIZE); void load(); }, 'record-control');
  const next = button('Next', () => { offset += DATASET_PAGE_SIZE; void load(); }, 'record-control');
  const paging = element('div', null, 'record-paging');
  paging.append(previous, next);
  const form = element('form', null, 'record-query');
  const term = element('input');
  term.type = 'search';
  term.maxLength = 120;
  term.placeholder = 'Search records';
  term.setAttribute('aria-label', 'Search records');
  const submit = element('button', 'Search', 'record-control');
  submit.type = 'submit';
  form.append(term, submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    search = term.value.trim();
    offset = 0;
    void load();
  });
  container.replaceChildren(form, status, records, paging);

  async function load() {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    previous.disabled = next.disabled = true;
    status.textContent = 'Loading City records…';
    try {
      const result = await city.loadDatasetPage(dataset, { offset, search, signal: controller.signal });
      if (controller.signal.aborted || !container.isConnected) return;
      records.replaceChildren();
      const labels = new Map(dataset.fields.map(field => [field.name, field.label]));
      for (const [index, row] of result.results.entries()) {
        const headline = Object.entries(row).find(([key, value]) => /^(name|title|address|description|asset_name|sensor_name)$/.test(key) && typeof value === 'string' && value.trim());
        const record = element('details', null, 'directory-record');
        record.append(element('summary', headline ? headline[1].slice(0, 144) : `Record ${number.format(offset + index + 1)}`));
        const facts = element('dl', null, 'facts');
        for (const [key, value] of Object.entries(row)) {
          if (value == null) continue;
          const printed = typeof value === 'object' ? JSON.stringify(value) : String(value);
          fact(facts, labels.get(key) || key.replaceAll('_', ' '), printed.slice(0, 320));
        }
        record.append(facts);
        records.append(record);
      }
      status.textContent = result.results.length ? `${number.format(offset + 1)}–${number.format(offset + result.results.length)} of ${number.format(result.total_count)} City records` : 'The City API returned no records.';
      previous.disabled = offset === 0;
      next.disabled = !result.results.length || offset + DATASET_PAGE_SIZE >= Math.min(result.total_count, 10_000);
      if (result.total_count > 10_000) status.textContent += ' · Full data export is linked above';
    } catch (error) {
      if (controller.signal.aborted || !container.isConnected) return;
      status.textContent = 'City records are unavailable.';
      records.replaceChildren(button('Try again', load, 'record-control'));
    }
  }

  void load();
  return () => request?.abort();
}

export function drawDatasetDetails(container, dataset, city, actions) {
  let cancelRecords;
  container.replaceChildren();
  if (dataset.description) container.append(element('p', dataset.description));
  const facts = element('dl', null, 'facts');
  fact(facts, 'City records', dataset.hasRecords ? number.format(dataset.count) : 'Published as a file or source page');
  fact(facts, 'Licence', dataset.license || 'Check the City source');
  fact(facts, 'Data period', dataset.period);
  fact(facts, 'Source modified', actions.formatDate(dataset.modified));
  container.append(facts);
  for (const layer of dataset.layers) container.append(button(`Show ${layer.title} on map`, () => actions.showLayer(layer), 'record-control directory-action'));
  const source = element('div', null, 'detail-links directory-source');
  source.append(external('Open City dataset', `${portal}${encodeURIComponent(dataset.id)}/`));
  if (dataset.reusable && dataset.hasRecords) source.append(external('Full data export', `${portal}${encodeURIComponent(dataset.id)}/export/`));
  container.append(source);
  if (dataset.files.length) {
    const files = element('ul', null, 'directory-files');
    for (const item of dataset.files) {
      const row = element('li');
      row.append(external(item.title, item.url));
      files.append(row);
    }
    container.append(files);
  }
  if (dataset.reusable && dataset.hasRecords) {
    const browser = element('div', null, 'directory-browser');
    browser.append(button('Browse City records', () => { cancelRecords = showRecords(browser, dataset, city); }, 'record-control'));
    container.append(browser);
  }
  return () => cancelRecords?.();
}
