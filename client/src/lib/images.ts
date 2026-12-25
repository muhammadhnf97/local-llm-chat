const MAX_IMAGE_BYTES = 1024 * 1024
const MAX_IMAGE_DIM = 1600

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader()
    r.onload = () => res(r.result as string)
    r.onerror = rej
    r.readAsDataURL(blob)
  })
}

export async function fileToDataUrl(f: File): Promise<string> {
  if (f.size <= MAX_IMAGE_BYTES) return blobToDataUrl(f)
  const bitmap = await createImageBitmap(f)
  let scale = Math.min(
    1,
    MAX_IMAGE_DIM / Math.max(bitmap.width, bitmap.height)
  )
  for (let i = 0; i < 10; i++) {
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, w, h)
    const blob = await new Promise<Blob | null>((res) =>
      canvas.toBlob(res, 'image/jpeg', 0.82)
    )
    if (blob && blob.size <= MAX_IMAGE_BYTES) return blobToDataUrl(blob)
    scale *= 0.75
  }
  return blobToDataUrl(f) // fallback: original (shouldn't happen)
}
