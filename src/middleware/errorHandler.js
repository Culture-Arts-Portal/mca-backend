const AppError = require('../utils/AppError');
const { nodeEnv } = require ('../config/env');

//Every error ends here. Express knows this is the error handler
// because it has FOUR arguements , so keep "next" even though it's unused .
// Every error answer has the shape agreed in API.md: { success: false, data: null, message }

module.exports = ( err, req, res, next) => {
    //1. Our own sorry card: show its status and message
    if (err instanceof AppError) {
        return res.status(err.status).json({ success: false, data: null, message: err.message });
    }

    //2. The browser sent broken JSON
    if (err.type === 'entity.parse.failed'){
        return res.status(400).json({ success: false, data: null, message: 'Request body is not valid JSON' });
    }

    //3. Anything else is a bug. Log WHERE it happened, never WHAT was sent.
    // An error's message can carry the data that caused it: a Prisma error prints the whole query,
    // with the email, phone or password hash in it. So we log the error's name and code and the
    // "at file:line" lines, and never err.message, req.body or the headers (they hold the token).
    const where = String(err.stack || '').split('\n').filter((line) => line.trim().startsWith('at ')).slice(0, 8);
    console.error([`[error] ${req.method} ${req.path}: ${err.name}${err.code ? ` (${err.code})` : ''}`, ...where].join('\n'));

    // Same rule for the answer: no err.message, even in development, because it can hold another field's value.
    const message = nodeEnv === 'production' ? 'Something went wrong' : `Something went wrong (${err.name}). See the server log.`;
    res.status(500).json({ success: false, data: null, message });
};
