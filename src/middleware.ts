import { defineMiddleware } from 'astro:middleware'

// Az oldalak ne ragadjanak be az app/böngésző gyorsítótárába frissítés után.
export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next()
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('text/html')) {
    response.headers.set('Cache-Control', 'public, max-age=0, must-revalidate')
  }
  return response
})
