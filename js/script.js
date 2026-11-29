'use strict';

const SERVICE = '12345678-1234-1234-1234-1234567890ab';
const CHARACTERISTIC = '12345678-1234-1234-1234-1234567890ac';
const $ = (id) => document.getElementById(id);

let device = null;
let characteristic = null;
let coordinates = null;
let soundEnabled = false;
let connected = false;
let connecting = false;
let historyItems = [];
let lastType = '';

function updateConnection(on, name = '') {
  connected = on;
  $('conn').textContent = on ? `Connected · ${name}` : 'BLE disconnected';
  $('dot').classList.toggle('on', on);
  $('connect').disabled = on || connecting;
  $('disconnect').disabled = !on;
  $('dble').textContent = on ? 'CONNECTED' : 'DISCONNECTED';
}

function updateConnectionMessage(message) {
  $('conn').textContent = message;
  $('dble').textContent = connected ? 'CONNECTED' : 'DISCONNECTED';
}

function setSensorState(id, statusId, active, activeText, normalText) {
  $(id).textContent = active ? 'DETECTED' : 'NORMAL';
  $(id).className = `value ${active ? 'bad' : 'good'}`;
  $(statusId).textContent = active ? activeText : normalText;
  $(statusId).className = `small ${active ? 'bad' : 'good'}`;
}

function addHistory(type, source) {
  historyItems.unshift(`${new Date().toLocaleTimeString()} · ${type} · ${source}`);
  historyItems = historyItems.slice(0, 8);

  const history = $('history');
  history.replaceChildren();
  for (const item of historyItems) {
    const entry = document.createElement('div');
    entry.className = 'event';
    entry.textContent = item;
    history.append(entry);
  }
}

function tone() {
  if (!soundEnabled) return;

  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('Audio playback is not supported by this browser.');

    const context = new AudioContextClass();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.frequency.value = 740;
    gain.gain.setValueAtTime(0.001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.24);
    oscillator.onended = () => context.close();
    oscillator.start();
    oscillator.stop(context.currentTime + 0.25);
  } catch (error) {
    console.error('Unable to play the alert tone:', error);
    soundEnabled = false;
    $('sound').textContent = '🔔 Sound OFF';
    $('sound').setAttribute('aria-pressed', 'false');
    $('dsound').textContent = 'UNAVAILABLE';
  }
}

function mapsUrl(query) {
  const location = coordinates
    ? `${coordinates.latitude},${coordinates.longitude}`
    : 'near me';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${query} near ${location}`)}`;
}

function createServiceCard(name, number, description, query) {
  const card = document.createElement('div');
  card.className = 'service';

  const heading = document.createElement('h3');
  heading.textContent = name;
  card.append(heading);

  const phone = document.createElement('div');
  phone.className = 'number';
  phone.textContent = number;
  card.append(phone);

  const details = document.createElement('div');
  details.className = 'small';
  details.textContent = description;
  card.append(details);

  const actions = document.createElement('div');
  actions.className = 'actions service-actions';

  if (number !== '—') {
    const callLink = document.createElement('a');
    callLink.className = 'btn';
    callLink.href = `tel:${number}`;
    callLink.textContent = `Call ${number}`;
    actions.append(callLink);
  }

  const mapLink = document.createElement('a');
  mapLink.className = 'btn secondary';
  mapLink.href = mapsUrl(query);
  mapLink.target = '_blank';
  mapLink.rel = 'noopener noreferrer';
  mapLink.textContent = 'Find nearby';
  actions.append(mapLink);
  card.append(actions);

  return card;
}

function route(type) {
  const services = [];
  let recommendation = 'No active emergency. Recommendations on standby.';

  if (type === 'FIRE' || type === 'FIRE_AND_GAS') {
    recommendation = 'Flame alarm: Fire & Rescue is the primary suggestion. Medical support is relevant if someone is injured.';
    services.push(createServiceCard('Fire & Rescue', '101', 'Fire-service contact option', 'fire station'));
    services.push(createServiceCard('Ambulance', '102', 'For injury or urgent medical need', 'hospital'));
    if (type === 'FIRE_AND_GAS') {
      services.push(createServiceCard('Integrated response', '112', 'Integrated emergency response', 'emergency service'));
    }
  } else if (type === 'GAS') {
    recommendation = 'Gas alarm: leave the suspected leak area, avoid flames and avoid operating switches nearby.';
    services.push(createServiceCard('Integrated response', '112', 'Request appropriate emergency assistance', 'emergency service'));
    services.push(createServiceCard('Fire & Rescue', '101', 'Fire / hazardous-gas response option', 'fire station'));
  } else if (type === 'EARTHQUAKE') {
    recommendation = 'Earthquake-like alarm: check safety and injuries; response options are listed below.';
    services.push(createServiceCard('Integrated response', '112', 'Integrated emergency response', 'emergency service'));
    services.push(createServiceCard('Police', '100', 'Police assistance option', 'police station'));
    services.push(createServiceCard('Ambulance', '102', 'If injury or urgent medical need', 'hospital'));
    services.push(createServiceCard('Nearby hospital', '—', 'Search nearby hospitals', 'hospital'));
  }

  $('recommend').textContent = recommendation;
  const serviceList = $('services');
  serviceList.replaceChildren();
  if (services.length) {
    serviceList.append(...services);
  } else {
    const allClear = document.createElement('div');
    allClear.className = 'service';
    const heading = document.createElement('h3');
    heading.textContent = 'All clear';
    const details = document.createElement('div');
    details.className = 'small';
    details.textContent = 'No active response recommendations.';
    allClear.append(heading, details);
    serviceList.append(allClear);
  }
}

function applyReading(type, values, source = 'ESP32 BLE') {
  const gas = values.gas ?? (type === 'GAS' || type === 'FIRE_AND_GAS');
  const flame = values.flame ?? (type === 'FIRE' || type === 'FIRE_AND_GAS');
  const earthquake = values.earthquake ?? (type === 'EARTHQUAKE');
  const vibration = values.vibration ?? (earthquake ? 0.68 : 0.03);
  const buzzer = values.buzzer ?? (type !== 'CLEAR');
  const info = {
    CLEAR: ['🟢', 'SYSTEM NORMAL', 'NO ACTIVE EMERGENCY', 'All monitored conditions are normal.'],
    GAS: ['⚠️', 'GAS ALERT', 'GAS DETECTED', 'Gas-hazard indication.'],
    FIRE: ['🔥', 'FIRE ALERT', 'FLAME DETECTED', 'Fire-service indication.'],
    FIRE_AND_GAS: ['🚨', 'CRITICAL ALERT', 'GAS + FLAME DETECTED', 'Combined gas and flame alarm.'],
    EARTHQUAKE: ['🌎', 'EARTHQUAKE ALERT', 'EARTHQUAKE-LIKE VIBRATION', 'Vibration alarm detected.'],
  }[type] || ['📡', 'SYSTEM', 'STATUS', ''];

  const active = type !== 'CLEAR';
  $('hero').className = `hero ${active ? 'alert' : 'clear'}`;
  $('icon').textContent = info[0];
  $('tag').textContent = info[1];
  $('title').textContent = info[2];
  $('msg').textContent = info[3];
  setSensorState('gas', 'gasS', gas, 'Gas alarm active', 'No gas alarm');
  setSensorState('flame', 'flameS', flame, 'Flame alarm active', 'No flame alarm');
  setSensorState('quake', 'quakeS', earthquake, 'Earthquake alarm active', 'No earthquake alarm');
  setSensorState('buzz', 'buzzS', buzzer, 'Buzzer ON', 'Buzzer OFF');
  $('vib').textContent = vibration.toFixed(2);
  $('vib').className = `value ${vibration >= 0.35 ? 'warn' : 'good'}`;

  const vibrationPercent = Math.round(vibration * 100);
  $('meter').style.width = `${vibrationPercent}%`;
  $('meter').parentElement.setAttribute('aria-valuenow', String(vibrationPercent));
  $('source').textContent = source;
  $('updated').textContent = `Updated ${new Date().toLocaleTimeString()}`;
  $('dfeed').textContent = 'DATA AVAILABLE';
  $('dmode').textContent = 'LIVE';
  $('raw').textContent = JSON.stringify({
    source,
    type,
    gas,
    flame,
    vibration: vibration.toFixed(2),
    earthquake,
    buzzer,
    timestamp: new Date().toISOString(),
  }, null, 2);

  route(type);
  if (type !== lastType) {
    addHistory(type, source);
    if (active) tone();
    lastType = type;
  }
}

function parseSensorPayload(line) {
  const parts = line.trim().split(',').map((part) => part.trim());
  if (parts.length !== 5 || parts.some((part) => part === '')) {
    $('raw').textContent = `Invalid payload. Expected exactly 5 comma-separated values.\n${line}`;
    return;
  }

  const [gasValue, flameValue, vibrationValue, earthquakeValue, buzzerValue] = parts.map(Number);
  const binaryValues = [gasValue, flameValue, earthquakeValue, buzzerValue];
  if (
    binaryValues.some((value) => value !== 0 && value !== 1)
    || !Number.isFinite(vibrationValue)
    || vibrationValue < 0
    || vibrationValue > 1
  ) {
    $('raw').textContent = 'Invalid payload. Use 0 or 1 for sensor flags and a vibration value from 0 to 1.';
    return;
  }

  const gas = gasValue === 1;
  const flame = flameValue === 1;
  const earthquake = earthquakeValue === 1;
  const buzzer = buzzerValue === 1;
  const type = gas && flame
    ? 'FIRE_AND_GAS'
    : flame
      ? 'FIRE'
      : gas
        ? 'GAS'
        : earthquake
          ? 'EARTHQUAKE'
          : 'CLEAR';

  applyReading(type, {
    gas,
    flame,
    vibration: vibrationValue,
    earthquake,
    buzzer,
  });
}

function handleDisconnected() {
  characteristic = null;
  updateConnection(false);
}

$('sound').addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  $('sound').textContent = `🔔 Sound ${soundEnabled ? 'ON' : 'OFF'}`;
  $('sound').setAttribute('aria-pressed', String(soundEnabled));
  $('dsound').textContent = soundEnabled ? 'ON' : 'OFF';
  if (soundEnabled) tone();
});

$('connect').addEventListener('click', async () => {
  if (!navigator.bluetooth) {
    updateConnectionMessage('Web Bluetooth requires Chrome or Edge on HTTPS or localhost.');
    return;
  }

  connecting = true;
  $('connect').disabled = true;
  updateConnectionMessage('Connecting to ESP32…');

  try {
    device = await navigator.bluetooth.requestDevice({
      filters: [{ name: 'EcoGuard_AI' }],
      optionalServices: [SERVICE],
    });
    device.removeEventListener('gattserverdisconnected', handleDisconnected);
    device.addEventListener('gattserverdisconnected', handleDisconnected);

    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE);
    characteristic = await service.getCharacteristic(CHARACTERISTIC);
    characteristic.removeEventListener('characteristicvaluechanged', handleSensorValue);
    characteristic.addEventListener('characteristicvaluechanged', handleSensorValue);
    await characteristic.startNotifications();
    updateConnection(true, device.name);
  } catch (error) {
    if (device?.gatt?.connected) device.gatt.disconnect();
    updateConnection(false);
    const message = error.name === 'NotFoundError'
      ? 'Connection cancelled.'
      : `BLE connection failed: ${error.message}`;
    updateConnectionMessage(message);
  } finally {
    connecting = false;
    $('connect').disabled = connected;
  }
});

function handleSensorValue(event) {
  const value = event.target.value;
  parseSensorPayload(new TextDecoder().decode(
    new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
  ));
}

$('disconnect').addEventListener('click', () => {
  if (device?.gatt?.connected) {
    device.gatt.disconnect();
  } else {
    handleDisconnected();
  }
});

$('locate').addEventListener('click', () => {
  if (!navigator.geolocation) {
    $('locstatus').textContent = 'Geolocation not supported.';
    return;
  }

  $('locstatus').textContent = 'Requesting location permission…';
  navigator.geolocation.getCurrentPosition((position) => {
    coordinates = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    };
    $('locstatus').textContent = 'Location permission granted for map searches.';
    route(lastType || 'CLEAR');
  }, () => {
    $('locstatus').textContent = 'Location not shared. Maps searches can still use near me.';
  }, {
    enableHighAccuracy: true,
    timeout: 10000,
    maximumAge: 60000,
  });
});
