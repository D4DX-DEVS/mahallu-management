import { Response } from 'express';
import { AuthRequest } from '../middleware/authMiddleware';
import { sendFailure } from '../utils/userMessages';
import { isValidId } from '../utils/scope';
import {
  NumberingSeriesId,
  isNumberingSeries,
  listNumbering,
  previewFormat,
  resetFormat,
  saveFormat,
} from '../services/numberingService';

/**
 * A Mahallu's number formats (receipts, vouchers, certificates, ids). Always the caller's own Mahallu;
 * a super admin works on the Mahallu picked in the header.
 */

const tenantOf = (req: AuthRequest, res: Response): string | null => {
  const tenantId = req.tenantId ? String(req.tenantId) : '';
  if (!isValidId(tenantId)) {
    res.status(400).json({ success: false, message: 'Please select a Mahallu before continuing.' });
    return null;
  }
  return tenantId;
};

const seriesOf = (req: AuthRequest, res: Response): NumberingSeriesId | null => {
  const series = req.params.series;
  if (!isNumberingSeries(series)) {
    res.status(404).json({ success: false, message: "We couldn't find that number series." });
    return null;
  }
  return series;
};

const formatInput = (req: AuthRequest) => ({
  pattern: typeof req.body?.pattern === 'string' ? req.body.pattern.trim() : req.body?.pattern,
  reset: req.body?.reset,
  next: req.body?.next,
});

// GET /api/numbering
export const getNumbering = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    if (!tenantId) return;
    res.json({ success: true, data: await listNumbering(tenantId) });
  } catch (error) {
    sendFailure(res, error, "We couldn't load the number settings right now. Please try again.");
  }
};

// POST /api/numbering/:series/preview — checks a format without saving it
export const previewNumbering = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    if (!tenantId) return;
    const series = seriesOf(req, res);
    if (!series) return;
    res.json({ success: true, data: await previewFormat(series, tenantId, formatInput(req)) });
  } catch (error) {
    sendFailure(res, error, "We couldn't check that pattern right now. Please try again.");
  }
};

// PUT /api/numbering/:series
export const updateNumbering = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    if (!tenantId) return;
    const series = seriesOf(req, res);
    if (!series) return;
    const data = await saveFormat(series, tenantId, formatInput(req), req.user?._id);
    res.json({ success: true, data, message: `${data.label} numbering saved` });
  } catch (error) {
    sendFailure(res, error, "We couldn't save the number format. Please try again.");
  }
};

// DELETE /api/numbering/:series — back to the default format
export const resetNumbering = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    if (!tenantId) return;
    const series = seriesOf(req, res);
    if (!series) return;
    const data = await resetFormat(series, tenantId);
    res.json({ success: true, data, message: `${data.label} numbering set back to the default` });
  } catch (error) {
    sendFailure(res, error, "We couldn't reset the number format. Please try again.");
  }
};
