const t = document.getElementById('t');
window.entrada.pergunta((q) => { document.getElementById('q').textContent = q; t.value = ''; t.focus(); });
t.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') window.entrada.enviar(t.value.trim());
  if (e.key === 'Escape') window.entrada.enviar('');
});
window.addEventListener('focus', () => t.focus());
t.focus();
