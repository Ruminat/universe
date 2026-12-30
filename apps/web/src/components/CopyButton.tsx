import { showToast } from '../lib/toast'
import './CopyButton.css'

interface Props {
  text: string
  label: string
}

export default function CopyButton({ text, label }: Props) {
  return (
    <span className='copy-control'>
      <button type='button' data-copy={text} aria-label={label} title={label}>
        <svg viewBox='0 0 16 16' aria-hidden='true' className='copy-icon'>
          <rect x='5.5' y='5.5' width='8' height='8' rx='1.5' />
          <path d='M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5' />
        </svg>
        <svg viewBox='0 0 16 16' aria-hidden='true' className='done-icon'>
          <path d='m3 8 3 3 7-7' />
        </svg>
        <svg viewBox='0 0 16 16' aria-hidden='true' className='error-icon'>
          <path d='M8 3v6m0 3h.01' />
        </svg>
      </button>
      <output className='sr-only' />
    </span>
  )
}

export function setupCopyButton(container: HTMLElement) {
  for (const control of container.querySelectorAll('.copy-control')) {
    const button = control.querySelector('button')!
    const status = control.querySelector('output')!
    let reset: ReturnType<typeof setTimeout>

    async function copy() {
      try {
        await navigator.clipboard.writeText(button.dataset.copy!)
        button.dataset.result = 'done'
        status.textContent = 'Скопировано'
      } catch {
        button.dataset.result = 'error'
        status.textContent = 'Не удалось скопировать'
        showToast('Не удалось скопировать', { tone: 'error' })
      }

      clearTimeout(reset)
      reset = setTimeout(() => {
        delete button.dataset.result
        status.textContent = ''
      }, 1800)
    }
    button.addEventListener('click', () => void copy())
  }
}
