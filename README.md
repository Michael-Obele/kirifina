# Kirifina

Offline-first workout log and planner: one static SvelteKit client for web,
Android (Capacitor) and desktop (Tauri), with an optional Bun sync server.

Public source, all rights reserved.

## M0 decisions (2026-12-10)

| Item | Choice |
| --- | --- |
| Name | **Kirifina** (renamed from the working name Inyo at Michael's request) |
| Repomix capture | Slim regeneration; kept out of the product repo |
| Copyright holder | Michael-Obele |
| Dev port | 5173 for the web dev server; Bun server on 3000 |

## Layout

- `apps/web` - SvelteKit static client (Tailwind + shadcn-svelte planned)
- `apps/server` - Bun server (health route first; auth and sync at M6)
- `packages/shared` - Valibot schemas, types and catalogue data
