// Wraps a route handler and reports its own duration, so the benchmark can
// compare handler time without HTTP noise.
export const timed = <C>(handler: (request: Request, context: C) => Promise<Response>) =>
  async (request: Request, context: C): Promise<Response> => {
    const start = performance.now()
    const response = await handler(request, context)
    response.headers.set("x-handler-ms", String(performance.now() - start))
    return response
  }
