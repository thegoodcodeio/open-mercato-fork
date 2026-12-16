/**
 * @jest-environment jsdom
 */
import * as React from 'react'
import { act, render, screen } from '@testing-library/react'
import { LazyClient } from '../LazyClient'

jest.mock('@open-mercato/shared/lib/i18n/context', () => ({
  useT: () => (key: string, fallback?: string) => fallback ?? key,
}))

jest.mock('@open-mercato/ui/backend/detail', () => ({
  LoadingMessage: ({ label }: { label: string }) => <p data-testid="loading-message">{label}</p>,
  ErrorMessage: ({ label }: { label: string }) => <p data-testid="error-message">{label}</p>,
}))

function Greeting({ name }: { name: string }) {
  return <p data-testid="greeting">Hello {name}</p>
}

describe('LazyClient', () => {
  it('shows a loading message, then the loaded component with its props', async () => {
    let resolve: (component: React.ComponentType<{ name: string }>) => void = () => undefined
    const load = jest.fn(() => new Promise<React.ComponentType<{ name: string }>>((done) => (resolve = done)))
    render(<LazyClient load={load} props={{ name: 'Ann' }} />)
    expect(screen.getByTestId('loading-message').textContent).toBe('Loading...')
    resolve(Greeting)
    expect((await screen.findByTestId('greeting')).textContent).toBe('Hello Ann')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('shows the given loading content instead of the message, nothing for null', async () => {
    let resolve: (component: React.ComponentType<{ name: string }>) => void = () => undefined
    const { container } = render(<LazyClient load={() => new Promise((done) => (resolve = done))} props={{ name: 'Ann' }} loading={null} />)
    expect(container.textContent).toBe('')
    await act(async () => {
      resolve(Greeting)
    })
    expect(screen.getByTestId('greeting').textContent).toBe('Hello Ann')
  })

  it('says the part could not be loaded when the chunk fails', async () => {
    render(<LazyClient load={() => Promise.reject(new Error('chunk failed'))} props={{ name: 'Ann' }} />)
    expect((await screen.findByTestId('error-message')).textContent).toBe('Could not load this part of the page. Reload the page to try again.')
  })

  it('ignores the import of a disposed mount, so a stale resolution cannot replace the current component', async () => {
    function Stale() {
      return <p data-testid="stale">Stale</p>
    }
    const resolvers: Array<(component: React.ComponentType<{ name: string }>) => void> = []
    const load = jest.fn(() => new Promise<React.ComponentType<{ name: string }>>((done) => resolvers.push(done)))
    render(
      <React.StrictMode>
        <LazyClient load={load} props={{ name: 'Ann' }} />
      </React.StrictMode>,
    )
    expect(load).toHaveBeenCalledTimes(2)
    resolvers[1](Greeting)
    expect((await screen.findByTestId('greeting')).textContent).toBe('Hello Ann')
    await act(async () => {
      resolvers[0](Stale)
    })
    expect(screen.queryByTestId('stale')).toBeNull()
    expect(screen.getByTestId('greeting').textContent).toBe('Hello Ann')
  })
})
