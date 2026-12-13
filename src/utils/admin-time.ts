const beijingTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'medium',
  timeStyle: 'medium',
  hour12: false,
})

export function displayBeijingTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '未提供' : beijingTime.format(date)
}

export function toBeijingField(value: string) {
  return new Date(Date.parse(value) + 8 * 60 * 60 * 1000).toISOString().slice(0, 16)
}

export function fromBeijingField(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u.test(value)) return ''
  const date = new Date(`${value}:00+08:00`)
  return Number.isFinite(date.getTime()) ? date.toISOString() : ''
}
