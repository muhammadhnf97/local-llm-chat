export const CAPS_LABELS: Record<string, string> = {
  thinking: 'think',
  vision: 'vision',
  tools: 'tools',
  audio: 'audio',
  embedding: 'embed',
}

export function visibleCaps(capabilities: string[] | undefined): string[] {
  return (capabilities ?? []).filter((c) => CAPS_LABELS[c])
}
