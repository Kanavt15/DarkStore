import { z } from 'zod';

// Zod tries out whether it may compile its checks with eval. The content policy of the pages
// forbids that, and browsers report every attempt. This has to run before any schema exists.
if ('document' in globalThis) z.config({ jitless: true });
