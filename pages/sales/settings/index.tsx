import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { Section } from '@/features/sales/parts'
import { ERROR_TEXT, saveBranch, saveCourse } from '@/lib/sales/actions'
import { useSales } from '@/lib/sales/store'
import type { Course } from '@/lib/sales/types'

const toFee = (s: string): number | null | 'bad' => {
  const t = s.replace(/[,\s₦]/g, '')
  if (!t) return null
  const n = Number(t)
  return Number.isInteger(n) && n >= 0 ? n : 'bad'
}

function CourseRow({ course }: { course: Course | null }) {
  const { run } = useSales()
  const [name, setName] = useState(course?.name ?? '')
  const [slot, setSlot] = useState(course?.slotFee?.toString() ?? '')
  const [school, setSchool] = useState(course?.schoolFee?.toString() ?? '')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const id = course?.id ?? 'new'
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const slotFee = toFee(slot)
    const schoolFee = toFee(school)
    if (slotFee === 'bad' || schoolFee === 'bad') {
      setMsg({ ok: false, text: 'Fees are whole naira, for example 200000.' })
      return
    }
    const r = run((d, ctx) => saveCourse(d, ctx, { id: course?.id ?? null, name, slotFee, schoolFee }))
    setMsg(r.ok ? { ok: true, text: course ? 'Saved.' : 'Course added.' } : { ok: false, text: ERROR_TEXT[r.code] })
    if (r.ok && !course) {
      setName('')
      setSlot('')
      setSchool('')
    }
  }
  return (
    <form onSubmit={submit} className="grid items-end gap-3 border-t py-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
      <Field>
        <FieldLabel htmlFor={`c-${id}-name`}>{course ? 'Course' : 'New course'}</FieldLabel>
        <Input id={`c-${id}-name`} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field>
        <FieldLabel htmlFor={`c-${id}-slot`}>Slot fee</FieldLabel>
        <Input id={`c-${id}-slot`} inputMode="numeric" placeholder="Not set" value={slot} onChange={(e) => setSlot(e.target.value)} />
      </Field>
      <Field>
        <FieldLabel htmlFor={`c-${id}-school`}>Full school fee</FieldLabel>
        <Input id={`c-${id}-school`} inputMode="numeric" placeholder="Not set" value={school} onChange={(e) => setSchool(e.target.value)} />
      </Field>
      <Button type="submit" variant="outline">
        {course ? 'Save' : 'Add'}
      </Button>
      {msg && <p className={`text-sm lg:col-span-4 ${msg.ok ? 'text-muted-foreground' : 'text-destructive'}`} role="status">{msg.text}</p>}
    </form>
  )
}

function BranchRow({ id, initial }: { id: string | null; initial: string }) {
  const { run } = useSales()
  const [name, setName] = useState(initial)
  const [msg, setMsg] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const r = run((d, ctx) => saveBranch(d, ctx, { id, name }))
    setMsg(r.ok ? (id ? 'Saved.' : 'Branch added.') : ERROR_TEXT[r.code])
    if (r.ok && !id) setName('')
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 border-t py-4">
      <Field className="max-w-xs">
        <FieldLabel htmlFor={`b-${id ?? 'new'}`}>{id ? 'Branch' : 'New branch'}</FieldLabel>
        <Input id={`b-${id ?? 'new'}`} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Button type="submit" variant="outline">
        {id ? 'Save' : 'Add'}
      </Button>
      {msg && <p className="text-sm text-muted-foreground" role="status">{msg}</p>}
    </form>
  )
}

function Settings() {
  const { data } = useSales()

  return (
    <AppShell section="settings" title="Settings" description="Courses and their fees, and branches.">
      <Section title="Courses and fees" description="The full school fee decides when a student counts as enrolled and what balance they owe. The slot fee is part of it.">
        <div>
          {data.courses.map((c) => (
            <CourseRow key={c.id} course={c} />
          ))}
          <CourseRow key={`new-${data.courses.length}`} course={null} />
        </div>
      </Section>

      <Section title="Branches">
        <div>
          {data.branches.map((b) => (
            <BranchRow key={b.id} id={b.id} initial={b.name} />
          ))}
          <BranchRow key={`new-${data.branches.length}`} id={null} initial="" />
        </div>
      </Section>
    </AppShell>
  )
}

export default signedIn(Settings)
