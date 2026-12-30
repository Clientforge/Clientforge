const express = require('express');
const router = express.Router();
const multer = require('multer');
const contactService = require('../services/contact.service');
const { processBayAreaVisitListFromContactImport } = require('../services/visitListCsvImport.service');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

function isShopmonkeyCustomerCsv(buffer) {
  const headerLine = buffer.toString('utf-8').split(/\r?\n/)[0] || '';
  return /shopmonkey customer id/i.test(headerLine);
}

router.get('/', async (req, res, next) => {
  try {
    const { page, limit, search, tag, provider, lastVisit, sortBy, visitFrom, visitTo } = req.query;
    const result = await contactService.listContacts(req.tenantId, {
      page: parseInt(page) || 1,
      limit: parseInt(limit) || 25,
      search,
      tag,
      provider,
      lastVisit,
      sortBy,
      visitFrom,
      visitTo,
    });
    res.json(result);
  } catch (err) { next(err); }
});

router.get('/tags', async (req, res, next) => {
  try {
    const tags = await contactService.listContactTags(req.tenantId);
    res.json({ tags });
  } catch (err) { next(err); }
});

router.get('/stats', async (req, res, next) => {
  try {
    const { search, tag, provider, lastVisit, sortBy, visitFrom, visitTo } = req.query;
    const stats = await contactService.getContactStats(req.tenantId, {
      search,
      tag,
      provider,
      lastVisit,
      sortBy,
      visitFrom,
      visitTo,
    });
    res.json(stats);
  } catch (err) { next(err); }
});

router.get('/export', async (req, res, next) => {
  try {
    const { search, tag, provider, lastVisit, sortBy, visitFrom, visitTo } = req.query;
    const { csv, total } = await contactService.exportContactsCsv(req.tenantId, {
      search,
      tag,
      provider,
      lastVisit,
      sortBy,
      visitFrom,
      visitTo,
    });
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="contacts-filtered-${date}.csv"`);
    res.setHeader('X-Export-Row-Count', String(total));
    res.send(csv);
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const contact = await contactService.createContact(req.tenantId, req.body);
    res.status(201).json(contact);
  } catch (err) { next(err); }
});

router.post('/import', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No CSV file provided' });
    }

    const source = req.body.source || 'import';
    const shopmonkey = isShopmonkeyCustomerCsv(req.file.buffer);
    const result = shopmonkey
      ? await contactService.importShopmonkeyFromCSV(
        req.tenantId,
        req.file.buffer,
        source === 'import' ? 'shopmonkey-import' : source,
        { skipDuplicates: true },
      )
      : await contactService.importFromCSV(req.tenantId, req.file.buffer, source);

    if (!shopmonkey) {
      const visitList = await processBayAreaVisitListFromContactImport(req.tenantId, req.file.buffer);
      if (visitList) result.visitList = visitList;
    }

    res.json(result);
  } catch (err) { next(err); }
});

router.post('/bulk-delete', async (req, res, next) => {
  try {
    const result = await contactService.bulkDeleteContacts(req.tenantId, req.body?.ids);
    res.json(result);
  } catch (err) { next(err); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const contact = await contactService.getContact(req.tenantId, req.params.id);
    res.json(contact);
  } catch (err) { next(err); }
});

router.put('/:id', async (req, res, next) => {
  try {
    const contact = await contactService.updateContact(req.tenantId, req.params.id, req.body);
    res.json(contact);
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const result = await contactService.deleteContact(req.tenantId, req.params.id);
    res.json(result);
  } catch (err) { next(err); }
});

module.exports = router;
