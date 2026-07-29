/**
 * Minimal quiz product filtering.
 * Matches answers against collection products by tag, option, product type, or price.
 */

/**
 * @typedef {Object} QuizProduct
 * @property {number|string} id
 * @property {string} title
 * @property {string} handle
 * @property {string} url
 * @property {number} priceMin
 * @property {number} priceMax
 * @property {string} price
 * @property {string} productType
 * @property {string[]} tags
 * @property {{name: string, values: string[]}[]} options
 * @property {string|null} image
 * @property {string} description
 */

/**
 * @typedef {Object} QuizCriterion
 * @property {'tag'|'option'|'product_type'|'price'} filterBy
 * @property {string} [value]
 * @property {number} [min]
 * @property {number} [max]
 * @property {number} [currencyDigits]
 * @property {string} [label]
 * @property {string} [displayValue]
 * @property {boolean} [priority]
 */

/**
 * Prefer products that match every criterion (AND).
 * If none do, fall back to products that match at least one, ranked by match count.
 * When a priority criterion exists, only the last one is hard-required:
 * top pick and recommendations must all match it.
 *
 * @param {QuizProduct[]} products
 * @param {QuizCriterion[]} criteria
 * @returns {QuizProduct[]}
 */
export function filterProducts(products, criteria) {
  if (!Array.isArray(products) || !products.length) return [];
  if (!Array.isArray(criteria) || !criteria.length) return [...products];

  const priorityCriteria = criteria.filter((criterion) => criterion.priority);
  const required = priorityCriteria.length ? priorityCriteria[priorityCriteria.length - 1] : null;

  const candidates = required
    ? products.filter((product) => matchesCriterion(product, required))
    : products;

  if (!candidates.length) return [];

  const scored = candidates.map((product) => {
    let score = 0;
    for (const criterion of criteria) {
      if (matchesCriterion(product, criterion)) score += 1;
    }
    return { product, score };
  });

  const perfect = scored.filter((entry) => entry.score === criteria.length);
  const pool = perfect.length ? perfect : scored.filter((entry) => entry.score > 0);

  return pool
    .sort((a, b) => b.score - a.score || a.product.title.localeCompare(b.product.title))
    .map((entry) => entry.product);
}

/**
 * @param {QuizProduct} product
 * @param {QuizCriterion} criterion
 * @returns {boolean}
 */
export function matchesCriterion(product, criterion) {
  switch (criterion.filterBy) {
    case 'price':
      return matchesPrice(product, criterion);
    case 'option':
      return matchesOption(product, criterion.value);
    case 'product_type':
      return matchesProductType(product, criterion.value);
    case 'tag':
    default:
      return matchesTag(product, criterion.value);
  }
}

/**
 * @param {QuizProduct} product
 * @param {string} [value]
 * @returns {boolean}
 */
function matchesTag(product, value) {
  const needle = normalize(value);
  if (!needle) return true;
  return (product.tags || []).some((tag) => normalize(tag) === needle);
}

/**
 * @param {QuizProduct} product
 * @param {string} [value]
 * @returns {boolean}
 */
function matchesOption(product, value) {
  const needle = normalize(value);
  if (!needle) return true;
  return (product.options || []).some((option) =>
    (option.values || []).some((optionValue) => normalize(optionValue) === needle)
  );
}

/**
 * @param {QuizProduct} product
 * @param {string} [value]
 * @returns {boolean}
 */
function matchesProductType(product, value) {
  const needle = normalize(value);
  if (!needle) return true;
  return normalize(product.productType) === needle;
}

/**
 * @param {QuizProduct} product
 * @param {QuizCriterion} criterion
 * @returns {boolean}
 */
function matchesPrice(product, criterion) {
  const digits = Number.isFinite(criterion.currencyDigits) ? Number(criterion.currencyDigits) : 2;
  const factor = 10 ** digits;
  const minCents = Math.round(Number(criterion.min ?? 0) * factor);
  const maxCents = Math.round(Number(criterion.max ?? Number.POSITIVE_INFINITY) * factor);
  const priceMin = Number(product.priceMin ?? 0);
  const priceMax = Number(product.priceMax ?? priceMin);

  return priceMin <= maxCents && priceMax >= minCents;
}

/**
 * @param {string} [value]
 * @returns {string}
 */
function normalize(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}
