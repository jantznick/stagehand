// Security findings routes - OpenAPI documentation moved to packages/api/src/openapi/

import { Router } from 'express';
import { unlink } from 'fs/promises';
import multer from 'multer';
import { prisma } from '../db.js';
import { protect } from '../middleware/authMiddleware.js';
import { requireProjectPermission } from '../middleware/requirePermission.js';
import { checkPermission } from '../utils/permissions.js';
import { addKnownVulnerability } from '../utils/findings.js';
import { API_ERROR_MESSAGES } from '../config/vulnerability-apis.js';

// Mounted at /api/v1/projects/:projectId/findings
const router = Router({ mergeParams: true });
router.use(protect);

// The permission check runs before this, so a file from someone without access is never stored.
const upload = multer({ dest: 'uploads/', limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

// GET / - all findings of one project
router.get('/', requireProjectPermission('project:read'), async (req, res) => {
  const findings = await prisma.finding.findMany({
    where: { asset: { projectId: req.params.projectId } },
    include: { verdict: true },
    orderBy: [{ severity: 'asc' }, { externalId: 'asc' }],
  });
  res.json(findings);
});

// POST / - add one finding by hand, for a known CVE or GHSA number
router.post('/', requireProjectPermission('project:update'), async (req, res) => {
  const { projectId } = req.params;
  const { vulnerabilityId, metadata } = req.body;
  if (typeof vulnerabilityId !== 'string' || !vulnerabilityId) {
    return res.status(400).json({ error: 'A vulnerabilityId is required.' });
  }

  try {
    const finding = await addKnownVulnerability(projectId, vulnerabilityId, {
      source: 'manual', package: metadata?.component, notes: metadata?.notes, addedBy: req.user.email,
    });
    if (!finding) return res.status(409).json({ error: 'A finding for this vulnerability already exists in this project.' });
    return res.status(201).json(finding);
  } catch (error) {
    if (error.message === API_ERROR_MESSAGES.RATE_LIMIT_EXCEEDED) {
      return res.status(429).json({ error: error.message });
    }
    throw error;
  }
});

// POST /bulk-upload - start importing findings from a CSV file
router.post('/bulk-upload', requireProjectPermission('project:update'), upload.single('file'), async (req, res) => {
  const { projectId } = req.params;
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded.' });
  }

  try {
    const job = await prisma.bulkUploadJob.create({
      data: {
        projectId,
        initiatedById: req.user.id,
        originalFilename: req.file.originalname,
        storedFilepath: req.file.path,
        status: 'PENDING',
      },
    });
    res.status(202).json({ message: 'File upload received. Processing has been initiated.', jobId: job.id });
  } catch (error) {
    await unlink(req.file.path).catch(() => {});
    console.error(`Error initiating bulk upload for project ${projectId}:`, error);
    res.status(500).json({ error: 'An error occurred while initiating the bulk upload.' });
  }
});

export default router;

// Mounted at /api/v1/projects/findings/bulk-upload: a job is asked for by its own id.
export const uploadJobRoutes = Router();
uploadJobRoutes.use(protect);
uploadJobRoutes.get('/:jobId', async (req, res) => {
  const { jobId } = req.params;
  try {
    const job = await prisma.bulkUploadJob.findUnique({ where: { id: jobId } });
    if (!job || !(await checkPermission(req.user, 'project:read', 'project', job.projectId))) {
      return res.status(404).json({ error: 'Job not found.' });
    }
    const { storedFilepath, errorReportPath, ...visible } = job;
    res.json(visible);
  } catch (error) {
    console.error(`Error fetching job status for job ${jobId}:`, error);
    res.status(500).json({ error: 'An error occurred while fetching the job status.' });
  }
});
