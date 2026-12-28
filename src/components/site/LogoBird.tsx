import Image from 'next/image'

import bird from '@/assets/logo-bird.png'

import styles from './LogoBird.module.css'

/**
 * Птица из логотипа театра (дрозд — turdus): вырезана из логотипа заказчика (657657.png,
 * прозрачный фон). Периодически прыгает (LogoBird.module.css); при prefers-reduced-motion
 * и в версии для слабовидящих сидит. Место и размер задаёт родитель (шапка, подвал).
 * `hat` — новогодний колпак на голове; прыгает и разворачивается вместе с птицей.
 */
export function LogoBird({ className, hat = false }: { className?: string; hat?: boolean }) {
  return (
    <span className={className} aria-hidden="true">
      <span className={styles.hopper}>
        <Image src={bird} alt="" sizes="96px" />
        {hat && <SantaHat />}
      </span>
    </span>
  )
}

/** Колпак откинут назад (птица смотрит вправо), помпон свисает за спину. */
function SantaHat() {
  return (
    <svg className={styles.hat} viewBox="0 0 40 34">
      {/* Конус: правый край поднимается к макушке, кончик плавно свисает назад к помпону. */}
      <path
        d="M7 25 C 8 20, 10 15, 13.5 12.5 C 11 11.5, 8 11.5, 5.5 12.5 C 8 8, 12 5, 17 5 C 25 5.5, 31 14, 33 25 Z"
        fill="#c8312f"
      />
      {/* Складка — лёгкая тень, чтобы колпак не был плоским. */}
      <path
        d="M13.5 12.5 C 17 11, 22 13, 25 18"
        fill="none"
        stroke="rgb(0 0 0 / 0.14)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <rect
        x="4"
        y="22.5"
        width="32"
        height="8"
        rx="4"
        fill="#fff"
        stroke="rgb(21 23 28 / 0.18)"
        strokeWidth="1"
      />
      <circle
        cx="5.5"
        cy="12.5"
        r="4.2"
        fill="#fff"
        stroke="rgb(21 23 28 / 0.18)"
        strokeWidth="1"
      />
    </svg>
  )
}
