import { checkPermission } from '../utils/permissions.js';

/** Stops the request unless the signed-in person may take `action` on the project in the address. */
export const requireProjectPermission = (action) => async (req, res, next) => {
  try {
    if (await checkPermission(req.user, action, 'project', req.params.projectId)) return next();
    return res.status(403).json({ error: 'You do not have permission to do this in this project.' });
  } catch (error) {
    return next(error);
  }
};
