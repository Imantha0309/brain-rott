export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function notFound(req, res, next) {
  next(new ApiError(404, 'not_found', 'That page is not here.'));
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  if (error instanceof ApiError) {
    return res.status(error.status).json({
      error: { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) },
    });
  }

  if (error?.type === 'entity.parse.failed') {
    return res.status(422).json({
      error: { code: 'parse_error', message: 'That JSON is not written right. Check the file.' },
    });
  }

  if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT_UNIQUE')) {
    return res.status(409).json({
      error: { code: 'duplicate', message: 'That is already in the list.' },
    });
  }

  console.error(error);
  return res.status(500).json({
    error: { code: 'server_error', message: 'Something broke on the server. Try again.' },
  });
}
