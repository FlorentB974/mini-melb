import { Marker } from './vendor/maplibre-gl.mjs';
import { cameras } from './camera-data.mjs';

export function addCameraPins(map, popover) {
  const title = popover.querySelector('h2');
  const description = popover.querySelector('.camera-description');
  const nearby = popover.querySelector('.nearby-cameras');
  const cameraSelect = nearby.querySelector('select');
  const player = popover.querySelector('.camera-player');
  const source = popover.querySelector('a');
  const closeButton = popover.querySelector('button');
  const narrow = matchMedia('(max-width: 600px)');
  const masthead = document.querySelector('.masthead');
  let selected;

  function close(restoreFocus = false) {
    if (!selected) return false;
    const { marker } = selected;
    selected = null;
    marker.setAttribute('aria-expanded', 'false');
    player.replaceChildren();
    popover.hidePopover();
    if (restoreFocus) marker.focus({ preventScroll: true });
    return true;
  }

  function place() {
    if (!selected || narrow.matches) return;
    const { left, right, bottom } = map.getContainer().getBoundingClientRect();
    const pin = selected.marker.getBoundingClientRect();
    const top = masthead.getBoundingClientRect().bottom;
    const gap = 10;
    if (pin.right < left || pin.left > right || pin.bottom < top || pin.top > bottom) {
      close();
      return;
    }
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    const nextTo = pin.right + gap + width <= right ? pin.right + gap : pin.left - gap - width;
    const center = (pin.top + pin.bottom - height) / 2;
    popover.style.left = `${Math.max(left + gap, Math.min(nextTo, right - width - gap))}px`;
    popover.style.top = `${Math.max(top + gap, Math.min(center, bottom - height - gap))}px`;
  }

  function showFeed(camera) {
    const snapshot = Boolean(camera.windyId);
    title.textContent = camera.title;
    description.textContent = snapshot ? `${camera.description} · Traffic snapshots` : camera.description;
    source.href = snapshot ? `https://www.windy.com/webcams/${camera.windyId}` : camera.source;
    source.textContent = snapshot ? 'Webcam provided by Windy.com' : `${camera.publisher} on YouTube`;

    const frame = document.createElement('iframe');
    frame.title = `${camera.title} ${snapshot ? 'traffic snapshots' : 'live camera'}`;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.allowFullscreen = true;
    if (snapshot) {
      const params = new URLSearchParams({
        webcamId: camera.windyId, playerType: 'day', interactive: 'true', loop: 'false', forceFullScreenOnOverlayPlay: 'false',
      });
      frame.src = `https://webcams.windy.com/webcams/public/embed/player?${params}`;
    } else {
      frame.allow = 'autoplay; fullscreen; picture-in-picture';
      frame.src = `https://www.youtube-nocookie.com/embed/${camera.videoId}?autoplay=1&mute=1&playsinline=1`;
    }
    player.replaceChildren(frame);
  }

  function open(camera, marker) {
    if (selected?.marker === marker) {
      close(true);
      return;
    }
    selected?.marker.setAttribute('aria-expanded', 'false');
    selected = { marker };
    marker.setAttribute('aria-expanded', 'true');

    const pin = marker.getBoundingClientRect();
    const colocated = pins.filter(({ button }) => {
      const other = button.getBoundingClientRect();
      return other.left < pin.right && other.right > pin.left && other.top < pin.bottom && other.bottom > pin.top;
    });
    cameraSelect.replaceChildren(...colocated.map(({ camera }) => new Option(camera.title, camera.id)));
    cameraSelect.value = camera.id;
    nearby.hidden = colocated.length < 2;
    showFeed(camera);

    if (!popover.matches(':popover-open')) popover.showPopover();
    place();
    closeButton.focus({ preventScroll: true });
  }

  const pins = cameras.map(camera => {
    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = 'camera-pin';
    marker.title = camera.title;
    marker.dataset.camera = camera.id;
    marker.setAttribute('aria-label', `Live camera: ${camera.title}`);
    marker.setAttribute('aria-haspopup', 'dialog');
    marker.setAttribute('aria-controls', popover.id);
    marker.setAttribute('aria-expanded', 'false');
    const icon = document.createElement('span');
    icon.className = 'camera-pin-face';
    icon.setAttribute('aria-hidden', 'true');
    marker.append(icon);
    new Marker({ element: marker, subpixelPositioning: true }).setLngLat(camera.coordinates).addTo(map);
    marker.addEventListener('click', event => {
      event.stopPropagation();
      open(camera, marker);
    });
    return { camera, button: marker };
  });

  cameraSelect.addEventListener('change', () => {
    const camera = cameras.find(camera => camera.id === cameraSelect.value);
    if (camera) showFeed(camera);
  });
  closeButton.addEventListener('click', () => close(true));
  document.addEventListener('pointerdown', event => {
    if (!popover.contains(event.target) && !event.target.closest?.('.camera-pin')) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && close(true)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, { capture: true });
  map.on('move', place);
  map.on('resize', place);
  function setVisible(visible) {
    if (!visible) close();
    for (const { button } of pins) button.hidden = !visible;
  }

  function showAll(orientation) {
    close();
    const longitudes = cameras.map(({ coordinates }) => coordinates[0]);
    const latitudes = cameras.map(({ coordinates }) => coordinates[1]);
    const bounds = [[Math.min(...longitudes), Math.min(...latitudes)], [Math.max(...longitudes), Math.max(...latitudes)]];
    const inset = map.getContainer().getBoundingClientRect();
    const layers = document.querySelector('.layer-panel').getBoundingClientRect();
    const bottomSheet = matchMedia('(max-width: 760px)').matches;
    map.fitBounds(bounds, {
      padding: {
        top: 110,
        right: 60,
        bottom: bottomSheet && layers.height ? layers.height + 70 : 60,
        left: bottomSheet ? 60 : Math.max(60, layers.right - inset.left + 28),
      },
      maxZoom: 13,
      ...orientation,
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 550,
    });
  }

  return { setVisible, showAll };
}
