# Images — upload, storage, re-injection

The image pipeline is small but security-relevant: it's the one place
arbitrary user bytes enter the filesystem.

## Trust model — never believe the client

`decode_image` in `core/images.py` is the single validation gate:

1. Accept data-URL or bare base64; strict-decode (`validate=True`).
2. Cap: 1 MB **decoded** — base64 inflation means the wire size is
   larger; the cap applies to what hits the disk.
3. **Sniff the magic bytes** — png/jpg/gif/webp signatures. The claimed
   mime is never consulted. (webp gets a double check: RIFF container
   plus `WEBP` at offset 8.)
4. Anything else → None → caller decides: 400 for chat attachments,
   400 for avatars.

Two different paths share this gate — chat images and persona avatars —
and both inherit the same protection. If you add a third upload kind,
route it through `decode_image` or justify why not.

## Storage

`uploads/` next to the code, filenames shaped as
`<slug>-<uuid8>.<ext>`:

- the slug (chat title or persona context) is pure convenience for
  humans browsing the folder;
- the uuid fragment is the security property — filenames are
  **unguessable**, which is why `GET /images/{id}` and the avatar
  endpoint need no auth in a single-user local app. Anyone who can
  reach localhost:8888 can read uploads in theory; the uuid means they
  can't enumerate them.

Serving is straight `FileResponse` with the stored sniffed mime.
`uploads/` is gitignored; the DB rows are the index.

## Lifecycle

```mermaid
flowchart LR
    U[base64 in request] --> D[decode_image<br/>strict validation]
    D --> S[save_named_upload<br/>uploads/]
    S --> R[(image row<br/>context_id, mime, path)]
    R --> SERVE[GET /images/id]
    R --> REINJ[re-injection into prompts<br/>base64 again — vision models]
    R --> DEL[chat delete<br/>file + row both go]
```

Deletion paths, both explicit:

- **Chat deletion** — paths are collected into memory first, files
  deleted, then rows, then contexts. Collecting first makes the order
  safe against partial failure; deleting rows before files would lose
  the only record of which files existed.
- **Avatar replace/clear** — old file deleted at write time.
- **Persona deletion** — avatar file deleted alongside.

Orphans (files without rows) can only arise from a crash mid-write;
nothing sweeps them. Acceptable at this scale — a future `sweep`
utility is a fine small task if the folder ever grows.

## The re-injection problem — the interesting part

Vision models cannot remember pixels. When an image is attached, it
travels with that one request; the text history records only words.
So when the user later asks "what about that image?", the model
literally cannot see what they mean — unless the image rides again.

Solution in `core/prompting.py`: if the query matches `IMAGE_REF_RE`
(image/photo/picture/screenshot/gambar/foto — English + Indonesian,
the user's languages), images from recent raw-tail exchanges are read
back from disk (`to_base64` — lazy: only when needed) and re-attached
to those history entries, capped at the 4 most recent image-bearing
exchanges (`IMAGE_REINJECT_LIMIT`).

Cost note: base64 images are heavy in the prompt — the cap and the
regex gate exist because re-injection is expensive. A vague reference
("that thing you mentioned") triggers nothing; only explicit
image-language does. Known limitation: the regex can't tell *which*
image is meant — recentness is the heuristic.

## The one DB cascade

`image.context_id` is the schema's only `on_delete=CASCADE`. In
practice deletion is explicit everywhere (files must be collected
first), so the cascade is a safety net, not the mechanism. Do not add
more cascades — explicit deletion ordering is what keeps files and
rows consistent.
