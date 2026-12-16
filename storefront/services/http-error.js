// An Error that carries the HTTP status its route should answer with.
// Services throw these; the storefront routes read error.status and fall back to 500 or 502.
function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

module.exports = { httpError };
