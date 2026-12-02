// Lets Node's built-in test runner load the app's extensionless TypeScript
// imports ('./selectors') the way Next's bundler does. Test-only; Node 22.15+.
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (error) {
      if (specifier.startsWith('.') && !/\.[cm]?[jt]sx?$/.test(specifier)) return next(`${specifier}.ts`, context)
      throw error
    }
  },
})
