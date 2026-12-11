import { startRabbitField } from './rabbit-field.js';
startRabbitField();
document.querySelectorAll('.brand,.mobile-brand').forEach(link => link.addEventListener('click', event => { event.preventDefault(); document.querySelector('[data-section="home"]').click(); }));
