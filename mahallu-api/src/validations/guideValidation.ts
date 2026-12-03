import { body, param } from 'express-validator';
import { boolField, idParam, intField, optionalLongText, requiredText } from './common';

/** Chapter, section and screenshot ids are slugs: they end up in URLs, anchors and file names. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const optionalString = (field: string, label: string, max: number) =>
  body(field)
    .optional({ values: 'falsy' })
    .isString()
    .withMessage(`Please enter the ${label} as text.`)
    .bail()
    .isLength({ max })
    .withMessage(`Please keep the ${label} to ${max} characters or less.`);

const stringList = (field: string, label: string, maxItems: number, maxLength: number) => [
  body(field).optional().isArray({ max: maxItems }).withMessage(`Please keep the ${label} to ${maxItems} or fewer.`),
  body(`${field}.*`)
    .isString()
    .withMessage(`Please enter each of the ${label} as text.`)
    .bail()
    .trim()
    .notEmpty()
    .withMessage(`Please fill in or remove the empty entry in the ${label}.`)
    .isLength({ max: maxLength })
    .withMessage(`Please keep each of the ${label} to ${maxLength} characters or less.`),
];

export const chapterIdParam = param('chapterId').matches(SLUG).isLength({ max: 80 }).withMessage('Please choose a valid chapter.');

export const saveChapterValidation = [
  chapterIdParam,
  requiredText('title', 'chapter title'),
  optionalString('titleEn', 'English title', 200),
  optionalString('summary', 'summary', 1000),
  boolField('hidden', 'hidden setting'),
  body('sections').isArray({ min: 1, max: 40 }).withMessage('A chapter needs between 1 and 40 sections.'),
  body('sections.*.sectionId')
    .isString()
    .bail()
    .matches(SLUG)
    .isLength({ max: 80 })
    .withMessage('A section id may use lowercase letters, numbers and hyphens only.'),
  body('sections')
    .custom((sections: Array<{ sectionId?: unknown }>) => {
      const ids = Array.isArray(sections) ? sections.map((section) => section?.sectionId) : [];
      if (new Set(ids).size !== ids.length) throw new Error('Two sections in this chapter have the same id.');
      return true;
    }),
  body('sections.*.title')
    .isString()
    .bail()
    .trim()
    .notEmpty()
    .withMessage('Please enter a title for every section.')
    .isLength({ max: 200 })
    .withMessage('Please keep each section title to 200 characters or less.'),
  optionalString('sections.*.intro', 'section introduction', 5000),
  ...stringList('sections.*.menu', 'menu trail', 6, 60),
  body('sections.*.to')
    .optional({ values: 'falsy' })
    .isString()
    .bail()
    .matches(/^\/[A-Za-z0-9/_-]*$/)
    .isLength({ max: 200 })
    .withMessage('The page link must be a path inside the app, like /families.'),
  body('sections.*.figure').optional({ values: 'falsy' }).isString().bail().matches(SLUG).isLength({ max: 80 }).withMessage('Please choose a valid screenshot.'),
  body('sections.*.figureUrl')
    .optional({ values: 'falsy' })
    .isURL({ protocols: ['https', 'http'], require_protocol: true, require_tld: false })
    .isLength({ max: 500 })
    .withMessage('Please upload the screenshot again.'),
  optionalString('sections.*.caption', 'screenshot caption', 300),
  ...stringList('sections.*.steps', 'steps', 30, 2000),
  ...stringList('sections.*.points', 'points', 30, 2000),
  optionalString('sections.*.tip', 'tip', 2000),
  optionalString('sections.*.note', 'note', 2000),
  optionalString('sections.*.warn', 'warning', 2000),
];

export const groupValidation = [
  requiredText('title', 'part title', { max: 150 }),
  intField('number', 'part number', { required: true, min: 1, max: 999 }),
  optionalLongText('description', 'description', 1000),
];

export const updateGroupValidation = [idParam('id', 'part'), ...groupValidation];

/** Runs after multer, so these read the text fields of the multipart form. */
export const uploadVideoValidation = [
  idParam('id', 'part'),
  requiredText('title', 'video title', { max: 150 }),
  intField('number', 'video number', { required: true, min: 1, max: 999 }),
  optionalLongText('description', 'description', 2000),
];

export const updateVideoValidation = [
  idParam('videoId', 'video'),
  requiredText('title', 'video title', { max: 150 }),
  intField('number', 'video number', { required: true, min: 1, max: 999 }),
  optionalLongText('description', 'description', 2000),
  body('groupId').optional({ values: 'falsy' }).isMongoId().withMessage('Please choose a valid part.'),
];
