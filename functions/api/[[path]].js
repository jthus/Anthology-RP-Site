import { fail } from '../../lib/server.js';

// Anything under /api that isn't a real route.
export function onRequest() { return fail(404, 'No such API route.'); }
