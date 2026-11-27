import { ApiError } from './errors.js';

export function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (result.success) {
      const target = req[source];
      if (source === 'params' || source === 'query') {
        // Express 5 exposes these as getters. Mutate the object it returns.
        for (const key of Object.keys(target)) delete target[key];
        Object.assign(target, result.data);
      } else {
        req[source] = result.data;
      }
      return next();
    }

    const fields = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join('.') || 'form';
      if (!fields[key]) fields[key] = issue.message;
    }

    return next(new ApiError(422, 'validation_error', 'Check the highlighted fields.', fields));
  };
}
