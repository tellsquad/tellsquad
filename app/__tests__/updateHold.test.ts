import { setUpdateHold, updateHeld, withUpdateHold } from '../src/updateHold'

describe('update hold', () => {
  it('is held while any holder has unsaved work', () => {
    expect(updateHeld()).toBe(false)
    setUpdateHold('chat:a', true)
    setUpdateHold('sign-in', true)
    setUpdateHold('chat:a', false)
    expect(updateHeld()).toBe(true)
    setUpdateHold('sign-in', false)
    expect(updateHeld()).toBe(false)
  })
})

describe('withUpdateHold', () => {
  it('holds while the work runs, also when it fails', async () => {
    let during = false
    await withUpdateHold(async () => {
      during = updateHeld()
    })
    expect(during).toBe(true)
    expect(updateHeld()).toBe(false)
    await expect(withUpdateHold(async () => Promise.reject(new Error('x')))).rejects.toThrow('x')
    expect(updateHeld()).toBe(false)
  })
})
