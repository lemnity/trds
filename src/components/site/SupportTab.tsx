'use client'

import {
  Button,
  Checkbox,
  FieldError,
  Input,
  Label,
  Radio,
  RadioGroup,
  TextArea,
  TextField,
} from '@heroui/react'
import { buttonVariants } from '@heroui/styles'
import { useEffect, useState, type FormEvent } from 'react'
import { Button as AriaButton, Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'

import {
  SUPPORT_MESSAGE_MAX,
  SUPPORT_TOPICS,
  SUPPORT_EMAIL,
  SUPPORT_EMAIL_CC,
  parseSupport,
  supportMailBody,
  supportSubject,
  type SupportErrors,
  type SupportRequest,
  type SupportTopic,
} from '@/modules/support'

import { postJson } from '../auth/api'
import { IS_STATIC_PREVIEW } from '../auth/session'
import { InlineNotice } from '../ui/InlineNotice'
import { diagnosticsReport, installErrorLog } from './errorLog'
import styles from './SupportTab.module.css'

const REPORT_MARK = '— Техническая информация —'
/** Почтовые программы режут длинные mailto — текст укорачиваем. */
const MAILTO_BODY_MAX = 1800

const mailHref = (req: SupportRequest) => {
  const body = supportMailBody(req)
  const short = body.length > MAILTO_BODY_MAX ? `${body.slice(0, MAILTO_BODY_MAX)}…` : body
  const cc = SUPPORT_EMAIL_CC.length ? `&cc=${encodeURIComponent(SUPPORT_EMAIL_CC.join(','))}` : ''
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(supportSubject(req))}${cc}&body=${encodeURIComponent(short)}`
}

/** Вставить свежий отчёт в текст: прежний отчёт (если был) заменяется, текст человека остаётся. */
const withReport = (message: string, report: string) => {
  const at = message.indexOf(REPORT_MARK)
  const own = (at >= 0 ? message.slice(0, at) : message).trimEnd()
  return own ? `${own}\n\n${report}` : report
}

type Sent = { kind: 'server' } | { kind: 'mail'; href: string }

/** Событие «открыть окно техподдержки» — для ссылок вне ярлыка (полоса «Бета» и т. п.). */
const OPEN_EVENT = 'turdus:support-open'

/** Открыть окно техподдержки, при необходимости — сразу с темой. true, если окно есть на странице. */
export const openSupport = (topic?: SupportTopic): boolean =>
  !window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { topic }, cancelable: true }))

/**
 * «Техподдержка» — вертикальный ярлык у левого края на всех страницах сайта (кроме входа
 * и регистрации). Открывает окно обращения: тема, текст, почта для ответа. Для темы «Ошибка на
 * сайте» — «Выявить ошибку»: в текст вставляются страница, браузер, экран и последние ошибки
 * вкладки (errorLog.ts). Отправка — `POST /api/support` (письмо разработчику); без сервера или при
 * сбое — письмо из почтовой программы.
 */
export function SupportTab() {
  const [isOpen, setOpen] = useState(false)
  const [topic, setTopic] = useState<SupportTopic | ''>('')
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState('')
  const [consent, setConsent] = useState(false)
  const [errors, setErrors] = useState<SupportErrors>({})
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<Sent | null>(null)
  const [problem, setProblem] = useState<{ text: string; mail: string } | null>(null)

  // Ошибки копятся с загрузки страницы — к моменту обращения они уже в журнале.
  useEffect(() => installErrorLog(), [])

  // Открытие извне (openSupport): окно с выбранной темой, если тема ещё не выбрана.
  useEffect(() => {
    const onOpen = (event: Event) => {
      event.preventDefault()
      const wanted = (event as CustomEvent<{ topic?: SupportTopic }>).detail?.topic
      if (wanted) setTopic((current) => current || wanted)
      setOpen(true)
    }
    window.addEventListener(OPEN_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_EVENT, onOpen)
  }, [])

  const onOpenChange = (open: boolean) => {
    setOpen(open)
    if (open) return
    // Закрыли после отправки — следующее обращение с чистого листа; черновик не трогаем.
    if (sent) {
      setTopic('')
      setMessage('')
      setConsent(false)
      setSent(null)
    }
    setProblem(null)
  }

  const detect = () => {
    setMessage((prev) => withReport(prev, diagnosticsReport()))
    setErrors((prev) => ({ ...prev, message: undefined }))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setProblem(null)
    const page = window.location.href
    const result = parseSupport({ topic, message, email, page, consent })
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    const mail = mailHref(result.value)
    if (IS_STATIC_PREVIEW) {
      setSent({ kind: 'mail', href: mail })
      window.location.href = mail
      return
    }
    setBusy(true)
    const { status, data } = await postJson<{ fields?: SupportErrors }>('/api/support', {
      topic,
      message,
      email,
      page,
      consent,
    })
    setBusy(false)
    if (status === 201) {
      setSent({ kind: 'server' })
      return
    }
    if (status === 400 && data?.fields) {
      setErrors(data.fields)
      return
    }
    setProblem({
      text:
        status === 429
          ? 'Слишком много обращений подряд. Попробуйте через 10 минут или отправьте письмом.'
          : 'Не получилось отправить. Попробуйте ещё раз или отправьте обращение письмом.',
      mail,
    })
  }

  return (
    <>
      <AriaButton className={styles.tab} onPress={() => setOpen(true)}>
        Техподдержка
      </AriaButton>
      <ModalOverlay
        isOpen={isOpen}
        onOpenChange={onOpenChange}
        isDismissable
        className={styles.overlay}
      >
        <Modal className={styles.modal}>
          <Dialog className={styles.dialog}>
            {({ close }) => (
              <>
                <div className={styles.head}>
                  <Heading slot="title" className={styles.title}>
                    Техподдержка
                  </Heading>
                  <AriaButton
                    className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                    onPress={close}
                  >
                    Закрыть
                  </AriaButton>
                </div>

                {sent?.kind === 'server' ? (
                  <div className={styles.form} role="status">
                    <InlineNotice tone="info" title="Обращение отправлено">
                      Спасибо! Мы разберёмся
                      {email.trim() ? ' и ответим на указанную почту.' : '.'}
                    </InlineNotice>
                    <Button onPress={close}>Готово</Button>
                  </div>
                ) : sent?.kind === 'mail' ? (
                  <div className={styles.form} role="status">
                    <InlineNotice tone="info" title="Письмо готово">
                      Открылась почтовая программа с заполненным письмом — отправьте его. Если почта
                      не открылась, напишите на {SUPPORT_EMAIL}.
                    </InlineNotice>
                    <a href={sent.href} className={styles.link}>
                      Открыть письмо ещё раз
                    </a>
                  </div>
                ) : (
                  <form className={styles.form} onSubmit={submit} noValidate>
                    <p className={styles.lead}>
                      Сайт в бета-версии. Расскажите, что пошло не так или что улучшить.
                    </p>
                    <RadioGroup
                      value={topic}
                      onChange={(value) => {
                        setTopic(value as SupportTopic)
                        setErrors((prev) => ({ ...prev, topic: undefined }))
                      }}
                      isInvalid={Boolean(errors.topic)}
                      validationBehavior="aria"
                      className={styles.topics}
                    >
                      <Label className={styles.legend}>Тема обращения</Label>
                      <div className={styles.chips}>
                        {SUPPORT_TOPICS.map((t) => (
                          <Radio key={t.id} value={t.id} className={styles.chip}>
                            <Radio.Content className={styles.chipBody}>
                              <Radio.Control className={styles.chipControl}>
                                <Radio.Indicator />
                              </Radio.Control>
                              <Label>{t.label}</Label>
                            </Radio.Content>
                          </Radio>
                        ))}
                      </div>
                      <FieldError>{errors.topic}</FieldError>
                    </RadioGroup>

                    <TextField
                      value={message}
                      onChange={(value) => {
                        setMessage(value)
                        setErrors((prev) => ({ ...prev, message: undefined }))
                      }}
                      isRequired
                      isInvalid={Boolean(errors.message)}
                      validationBehavior="aria"
                    >
                      <Label>Сообщение</Label>
                      <TextArea
                        rows={topic === 'error' ? 8 : 5}
                        maxLength={SUPPORT_MESSAGE_MAX}
                        placeholder={
                          topic === 'error'
                            ? 'Что вы делали и что пошло не так'
                            : 'Опишите ваш вопрос'
                        }
                      />
                      <FieldError>{errors.message}</FieldError>
                    </TextField>

                    {topic === 'error' && (
                      <div className={styles.detect}>
                        <Button variant="outline" onPress={detect}>
                          Выявить ошибку
                        </Button>
                        <p className={styles.hint}>
                          Добавит в сообщение адрес страницы, браузер, размер экрана и ошибки,
                          которые сайт заметил на этой вкладке. Текст можно проверить перед
                          отправкой.
                        </p>
                      </div>
                    )}

                    <TextField
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      value={email}
                      onChange={(value) => {
                        setEmail(value)
                        setErrors((prev) => ({ ...prev, email: undefined }))
                      }}
                      isInvalid={Boolean(errors.email)}
                      validationBehavior="aria"
                    >
                      <Label>Почта для ответа</Label>
                      <Input placeholder="Необязательно" />
                      <FieldError>{errors.email}</FieldError>
                    </TextField>

                    <Checkbox
                      isSelected={consent}
                      onChange={(value) => {
                        setConsent(value)
                        setErrors((prev) => ({ ...prev, consent: undefined }))
                      }}
                      isRequired
                      isInvalid={Boolean(errors.consent)}
                      validationBehavior="aria"
                    >
                      <Checkbox.Content>
                        <Checkbox.Control>
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                        <Label>Согласен на обработку персональных данных</Label>
                      </Checkbox.Content>
                      <FieldError>{errors.consent}</FieldError>
                    </Checkbox>
                    <p className={styles.hint}>
                      Обращение и почту для ответа театр обрабатывает, чтобы ответить вам:{' '}
                      <a href="/documents/personal-data" target="_blank" rel="noopener">
                        согласие на обработку персональных данных
                      </a>
                      ,{' '}
                      <a href="/documents/privacy" target="_blank" rel="noopener">
                        политика в отношении обработки персональных данных
                      </a>
                      .
                    </p>

                    {problem && (
                      <InlineNotice tone="danger" title="Обращение не отправлено">
                        {problem.text} <a href={problem.mail}>Отправить письмом</a>
                      </InlineNotice>
                    )}
                    <Button type="submit" fullWidth isPending={busy}>
                      {busy ? 'Отправляем…' : 'Отправить'}
                    </Button>
                  </form>
                )}
              </>
            )}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </>
  )
}
