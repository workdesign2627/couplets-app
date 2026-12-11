import { handle } from './delivery.mjs';

Deno.serve(request => handle(request, (name: string) => Deno.env.get(name)));
