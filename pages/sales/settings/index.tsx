import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { MoneyInput, Section } from '@/features/sales/parts'
import { saved } from '@/features/sales/feedback'
import { num } from '@/features/sales/format'
import { ERROR_TEXT, saveBranch, saveClass, saveCourse } from '@/lib/sales/actions'
import { useSales } from '@/lib/sales/store'
import type { Branch, BranchClass, Course } from '@/lib/sales/types'

const toFee = (s: string): number | null | 'bad' => {
  const t = s.replace(/[,\s₦]/g, '')
  if (!t) return null
  const n = Number(t)
  return Number.isInteger(n) && n >= 0 ? n : 'bad'
}

function CourseRow({ course }: { course: Course | null }) {
  const { run } = useSales()
  const [name, setName] = useState(course?.name ?? '')
  const [slot, setSlot] = useState(course?.slotFee == null ? '' : num(course.slotFee))
  const [school, setSchool] = useState(course?.schoolFee == null ? '' : num(course.schoolFee))
  const [error, setError] = useState('')
  const id = course?.id ?? 'new'
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const slotFee = toFee(slot)
    const schoolFee = toFee(school)
    if (slotFee === 'bad' || schoolFee === 'bad') {
      setError('Fees are whole naira, for example 200,000.')
      return
    }
    const r = run((d, ctx) => saveCourse(d, ctx, { id: course?.id ?? null, name, slotFee, schoolFee }))
    setError(r.ok ? '' : ERROR_TEXT[r.code])
    if (r.ok) saved(course ? `Changes to ${name.trim()} saved` : `${name.trim()} added`)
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
        <MoneyInput id={`c-${id}-slot`} placeholder="Not set" value={slot} onValueChange={setSlot} />
      </Field>
      <Field>
        <FieldLabel htmlFor={`c-${id}-school`}>Full school fee</FieldLabel>
        <MoneyInput id={`c-${id}-school`} placeholder="Not set" value={school} onValueChange={setSchool} />
      </Field>
      <Button type="submit" variant="outline">
        {course ? 'Save' : 'Add'}
      </Button>
      {error && <p className="text-sm text-destructive lg:col-span-4" role="alert">{error}</p>}
    </form>
  )
}

function BranchRow({ id, initial }: { id: string | null; initial: string }) {
  const { run } = useSales()
  const [name, setName] = useState(initial)
  const [error, setError] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const r = run((d, ctx) => saveBranch(d, ctx, { id, name }))
    setError(r.ok ? '' : ERROR_TEXT[r.code])
    if (r.ok) saved(id ? `Changes to ${name.trim()} saved` : `${name.trim()} branch added`)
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
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </form>
  )
}

function ClassRow({ branch, cls }: { branch: Branch; cls: BranchClass | null }) {
  const { run } = useSales()
  const [name, setName] = useState(cls?.name ?? '')
  const [error, setError] = useState('')
  const fieldId = `cl-${cls?.id ?? `new-${branch.id}`}`
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const r = run((d, ctx) => saveClass(d, ctx, { id: cls?.id ?? null, branchId: branch.id, name }))
    setError(r.ok ? '' : r.code === 'invalid' ? `Give it a name ${branch.name} does not already have, up to 80 characters.` : ERROR_TEXT[r.code])
    if (r.ok) saved(cls ? `Changes to ${name.trim()} saved` : `${name.trim()} added to ${branch.name}`)
    if (r.ok && !cls) setName('')
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 py-2">
      <Field className="max-w-xs">
        <FieldLabel htmlFor={fieldId}>{cls ? 'Class' : `New class at ${branch.name}`}</FieldLabel>
        <Input id={fieldId} placeholder={cls ? undefined : 'Weekday, Weekend, Premium…'} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Button type="submit" variant="outline">
        {cls ? 'Save' : 'Add'}
      </Button>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </form>
  )
}

function Settings() {
  const { data } = useSales()

  return (
    <AppShell section="settings" title="Settings" description="Courses and their fees, branches, and the classes run at each branch.">
      <Section title="Courses and fees" description="The full school fee decides when a student counts as enrolled and what balance they owe. The slot fee is part of it.">
        <div>
          {data.courses.map((c) => (
            <CourseRow key={c.id} course={c} />
          ))}
          <CourseRow key={`new-${data.courses.length}`} course={null} />
        </div>
      </Section>

      <Section
        title="Branches and classes"
        description="Branches are the locations on the enquiry form, and imports match them. Classes are what a lead settles on with the telemarketer later, such as weekday or weekend; they are optional on each lead."
      >
        <div>
          {data.branches.map((b) => {
            const classes = data.classes.filter((c) => c.branchId === b.id)
            return (
              <div key={b.id}>
                <BranchRow id={b.id} initial={b.name} />
                <div className="mb-4 ml-3 border-l pl-4 md:ml-6">
                  {classes.map((c) => (
                    <ClassRow key={c.id} branch={b} cls={c} />
                  ))}
                  <ClassRow key={`new-${classes.length}`} branch={b} cls={null} />
                </div>
              </div>
            )
          })}
          <BranchRow key={`new-${data.branches.length}`} id={null} initial="" />
        </div>
      </Section>

    </AppShell>
  )
}

export default signedIn(Settings)
