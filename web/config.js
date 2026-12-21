// Where the API lives. Change this if the backend moves.
window.API_BASE = 'https://dellivery-ndr-rescue-b44u.onrender.com';
// Local development: open http://localhost:5173/?api=http://localhost:8787
if (location.hostname === 'localhost') {
  const api = new URLSearchParams(location.search).get('api');
  if (api) window.API_BASE = api;
}
