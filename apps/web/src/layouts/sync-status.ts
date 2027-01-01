export function pendingChangesLabel(count: number) {
  if (count <= 0) return ''
  const mod100 = count % 100
  const mod10 = count % 10
  const word =
    mod100 >= 11 && mod100 <= 14
      ? 'несохранённых изменений'
      : mod10 === 1
        ? 'несохранённое изменение'
        : mod10 >= 2 && mod10 <= 4
          ? 'несохранённых изменения'
          : 'несохранённых изменений'
  return `${count} ${word}`
}
