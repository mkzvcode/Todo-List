import '@fontsource/oswald/400.css';
import '@fontsource/oswald/500.css';
import '@fontsource/oswald/600.css';
import { startRabbitField } from './rabbit-field.js';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import './style.css';


// Dot-matrix numerals are generated as SVG so they stay crisp at every size.
const digits = {
  '0': ['01110','11011','11011','11011','11011','11011','01110'],
  '1': ['00100','01100','00100','00100','00100','00100','01110'],
  '2': ['01110','11011','00011','00110','01100','11000','11111'],
  '3': ['11110','00011','00011','01110','00011','00011','11110'],
  '4': ['00010','00110','01110','11010','11111','00010','00010'],
  '5': ['11111','11000','11000','11110','00011','00011','11110'],
  '6': ['01110','11000','11000','11110','11011','11011','01110'],
  '7': ['11111','00011','00110','00110','01100','01100','01100'],
  '8': ['01110','11011','11011','01110','11011','11011','01110'],
  '9': ['01110','11011','11011','01111','00011','00011','01110']
};
const svgNS = 'http://www.w3.org/2000/svg';
document.querySelectorAll('.count, .dot-number').forEach(element => {
  const value = element.textContent.trim();
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${value.length * 36 - 6} 42`);
  svg.setAttribute('aria-hidden', 'true');
  value.split('').forEach((character, index) => (digits[character] || []).forEach((row, y) => [...row].forEach((pixel, x) => {
    if (pixel !== '1') return;
    const dot = document.createElementNS(svgNS, 'circle');
    dot.setAttribute('cx', String(index * 36 + x * 6 + 3));
    dot.setAttribute('cy', String(y * 6 + 3));
    dot.setAttribute('r', '2.1');
    svg.appendChild(dot);
  })));
  element.setAttribute('aria-label', value);
  element.textContent = '';
  element.appendChild(svg);
});
const voice = document.querySelector('.voice-button');

voice.addEventListener('click', () => {
  const active = voice.getAttribute('aria-pressed') !== 'true';
  voice.setAttribute('aria-pressed', String(active));
  voice.setAttribute('aria-label', active ? 'Остановить демонстрацию записи' : 'Показать состояние записи');
  document.querySelector('.voice-caption').textContent = active ? 'Я слушаю... Нажмите, чтобы остановить' : 'Нажмите, чтобы говорить';
});
document.querySelectorAll('[data-day]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('[data-day]').forEach(item => { const selected = item === button; item.classList.toggle('selected', selected); item.setAttribute('aria-pressed', String(selected)); });
  document.querySelector('#voice-title').textContent = button.textContent;
}));
const dotline = document.querySelector('.dotline');
dotline.textContent = '';
for (let i = 0; i < 43; i++) {
  const dot = document.createElement('span');
  dot.style.setProperty('--i', i);
  dotline.appendChild(dot);
}

startRabbitField();



