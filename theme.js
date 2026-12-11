document.querySelectorAll('.brand').forEach(link => link.addEventListener('click', event => { event.preventDefault(); document.querySelector('[data-section="home"]').click(); }));
