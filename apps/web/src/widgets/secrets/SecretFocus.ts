// Последний ввод — с клавиатуры? Программный фокус в поле на телефоне открывает экранную клавиатуру,
// поэтому туда фокус ставится только при работе с клавиатуры.
let viaKeyboard = false
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => (viaKeyboard = true), true)
  window.addEventListener('pointerdown', () => (viaKeyboard = false), true)
}

export function secretViaKeyboard() {
  return viaKeyboard
}
