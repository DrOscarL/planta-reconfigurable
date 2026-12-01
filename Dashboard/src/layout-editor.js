// Editor de la matriz de estaciones. Simula lo que detectaría la cámara:
// mover, girar, quitar y añadir cubos. No sabe nada de Three.js: solo entrega
// una nueva disposición con `onChange` y recibe la vigente con `setLayout`.

import { GRID, STATION_ORDER, REQUIRED } from './topology.js';

// Orientación de la estación vista desde arriba (rotation 0 mira hacia el frente de la escena).
const ARROWS = { 0: '↓', 90: '→', 180: '↑', 270: '←' };
const hex = (color) => `#${color.toString(16).padStart(6, '0')}`;

export function createLayoutEditor({ matrixEl, selectedEl, rotateButton, removeButton, paletteEl, catalog, onChange }) {
  let layout = [];
  let selected = null; // { type, placed }

  const at = (row, col) => layout.find((station) => station.row === row && station.col === col);
  const find = (type) => layout.find((station) => station.type === type);

  function describe() {
    if (!selected) return 'Selecciona un cubo de la matriz para moverlo, girarlo o quitarlo.';
    const label = catalog[selected.type].label;
    if (!selected.placed) return `${label} sin colocar. Haz clic en una celda libre para añadirlo.`;
    const station = find(selected.type);
    return `${label} · fila ${station.row + 1}, columna ${station.col + 1} · orientación ${ARROWS[station.rotation]}. Haz clic en una celda libre para moverlo.`;
  }

  function render() {
    const focused = document.activeElement?.closest?.('.cell');
    const focusKey = focused && matrixEl.contains(focused) ? `${focused.dataset.row},${focused.dataset.col}` : null;

    let cells = '';
    for (let row = 0; row < GRID.rows; row += 1) {
      for (let col = 0; col < GRID.cols; col += 1) {
        const station = at(row, col);
        const place = `fila ${row + 1}, columna ${col + 1}`;
        if (station) {
          const def = catalog[station.type];
          const chosen = selected?.placed && selected.type === station.type;
          cells += `<button type="button" class="cell has-station${chosen ? ' is-selected' : ''}" data-row="${row}" data-col="${col}" style="--station-color:${hex(def.color)}" aria-pressed="${chosen}" aria-label="${def.label}, ${place}, orientación ${ARROWS[station.rotation]}">
            <span class="cell-top"><i class="cell-swatch"></i><span class="cell-name">${def.label}</span><span class="cell-short">${def.label[0]}</span></span>
            <span class="cell-dir" aria-hidden="true">${ARROWS[station.rotation]}</span>
          </button>`;
        } else {
          cells += `<button type="button" class="cell" data-row="${row}" data-col="${col}" aria-label="Celda libre, ${place}"></button>`;
        }
      }
    }
    matrixEl.innerHTML = cells;
    matrixEl.classList.toggle('has-selection', Boolean(selected));
    if (focusKey) matrixEl.querySelector(`.cell[data-row="${focusKey.split(',')[0]}"][data-col="${focusKey.split(',')[1]}"]`)?.focus();

    const missing = STATION_ORDER.filter((type) => !find(type));
    paletteEl.innerHTML = missing.length
      ? missing.map((type) => {
          const chosen = selected && !selected.placed && selected.type === type;
          return `<button type="button" class="palette-chip${chosen ? ' is-selected' : ''}" data-type="${type}" style="--station-color:${hex(catalog[type].color)}" aria-pressed="${chosen}"><i class="cell-swatch"></i>${catalog[type].label}</button>`;
        }).join('')
      : '<span class="palette-empty">Todas las estaciones están en la matriz.</span>';

    selectedEl.textContent = describe();
    rotateButton.disabled = !(selected && selected.placed);
    removeButton.disabled = !(selected && selected.placed && !REQUIRED.includes(selected.type));
  }

  matrixEl.addEventListener('click', (event) => {
    const cell = event.target.closest('.cell');
    if (!cell) return;
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);
    const station = at(row, col);
    if (station) {
      const same = selected?.placed && selected.type === station.type;
      selected = same ? null : { type: station.type, placed: true };
      render();
      return;
    }
    if (!selected) return;
    if (selected.placed) onChange(layout.map((item) => (item.type === selected.type ? { ...item, row, col } : item)));
    else onChange([...layout, { type: selected.type, row, col, rotation: 0 }]);
    render();
  });

  paletteEl.addEventListener('click', (event) => {
    const chip = event.target.closest('.palette-chip');
    if (!chip) return;
    const same = selected && !selected.placed && selected.type === chip.dataset.type;
    selected = same ? null : { type: chip.dataset.type, placed: false };
    render();
  });

  rotateButton.addEventListener('click', () => {
    if (!selected?.placed) return;
    onChange(layout.map((item) => (item.type === selected.type ? { ...item, rotation: (item.rotation + 90) % 360 } : item)));
  });

  removeButton.addEventListener('click', () => {
    if (!selected?.placed || REQUIRED.includes(selected.type)) return;
    const type = selected.type;
    selected = null;
    onChange(layout.filter((item) => item.type !== type));
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && selected) {
      selected = null;
      render();
    }
  });

  return {
    setLayout(next) {
      layout = next;
      if (selected) selected.placed = Boolean(find(selected.type));
      render();
    },
  };
}
