/** Mounted after the /api router: catches anything unmatched under /api. */
export function notFound(req, res) {
  res.status(404).json({ error: 'Not found' });
}

export default notFound;
