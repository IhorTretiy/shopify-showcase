import { Component } from '@theme/component';
import { filterProducts } from '@theme/quiz-filter';
import { formatMoney } from '@theme/money-formatting';
import { isClickedOutside, isMobileBreakpoint, prefersReducedMotion } from '@theme/utilities';

/**
 * @typedef {{ type: 'choice', value: string } | { type: 'range', min: number, max: number }} QuizSavedAnswer
 * @typedef {{ version: number, stepIndex: number, view: 'flow' | 'results', answers: Record<string, QuizSavedAnswer> }} QuizSavedState
 */

class QuizComponent extends Component {
  #index = 0;
  #busy = false;
  #showingResults = false;
  #flowVisible = true;
  /** @type {ReturnType<typeof setInterval>|null} */
  #loadingInterval = null;
  /** @type {import('@theme/quiz-filter').QuizProduct[]|null} */
  #products = null;

  connectedCallback() {
    super.connectedCallback();

    try {
      this.#layoutSteps();
      if (!this.#restoreState()) {
        this.#applyDefaults();
        this.#show(this.#index);
      }
    } finally {
      this.setAttribute('data-ready', '');
    }

    if (window.Shopify?.designMode) {
      document.addEventListener('shopify:block:select', this.#onBlockSelect);
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#clearLoadingTimer();
    document.removeEventListener('shopify:block:select', this.#onBlockSelect);
    document.removeEventListener('click', this.#onDocClick);
  }

  updatedCallback() {
    super.updatedCallback();
    this.#products = null;
    this.#showingResults = false;
    this.removeAttribute('data-ready');

    try {
      this.#layoutSteps();
      this.#applyDefaults();
      this.#show(this.#index);
    } finally {
      this.setAttribute('data-ready', '');
    }
  }

  next() {
    if (this.#busy || this.#showingResults) return;
    if (!this.#isStepComplete() && !window.Shopify?.designMode) return;

    if (this.#index >= this.#steps.length - 1) {
      this.#finish();
      return;
    }

    this.#go(this.#index + 1);
  }

  previous() {
    if (this.#busy || this.#showingResults) return;
    this.#go(this.#index - 1);
  }

  retake() {
    if (this.#busy) return;

    this.#clearLoadingTimer();
    this.#clearState();
    this.#showingResults = false;
    this.#setResultsVisible(false);
    this.#setLoadingVisible(false);
    this.#resetAnswers();
    this.#applyDefaults();
    this.#show(0);
    this.#scrollToView(this);
  }

  toggleDescription() {
    const { productDescBlock, productDesc, descToggle } = this.refs;
    if (
      !(productDescBlock instanceof HTMLElement) ||
      !(productDesc instanceof HTMLElement) ||
      !(descToggle instanceof HTMLElement)
    ) {
      return;
    }

    if (productDescBlock.dataset.animating === 'true') return;

    const expanding = !productDescBlock.classList.contains('is-expanded');
    const moreLabel = this.dataset.moreLabel || 'More';
    const lessLabel = this.dataset.lessLabel || 'Less';

    if (prefersReducedMotion()) {
      productDescBlock.classList.toggle('is-expanded', expanding);
      productDesc.style.maxHeight = '';
      descToggle.textContent = expanding ? lessLabel : moreLabel;
      descToggle.setAttribute('aria-expanded', expanding ? 'true' : 'false');
      return;
    }

    productDescBlock.dataset.animating = 'true';
    const startHeight = productDesc.getBoundingClientRect().height;

    const finish = () => {
      productDesc.style.maxHeight = '';
      delete productDescBlock.dataset.animating;
    };

    if (expanding) {
      productDescBlock.classList.add('is-expanded');
      const endHeight = productDesc.scrollHeight;
      productDesc.style.maxHeight = `${startHeight}px`;
      requestAnimationFrame(() => {
        productDesc.style.maxHeight = `${endHeight}px`;
      });
      descToggle.textContent = lessLabel;
      descToggle.setAttribute('aria-expanded', 'true');
    } else {
      const collapsedHeight = this.#descriptionCollapsedHeight(productDesc);
      productDesc.style.maxHeight = `${startHeight}px`;
      productDescBlock.classList.remove('is-expanded');
      requestAnimationFrame(() => {
        productDesc.style.maxHeight = `${collapsedHeight}px`;
      });
      descToggle.textContent = moreLabel;
      descToggle.setAttribute('aria-expanded', 'false');
    }

    const onEnd = (event) => {
      if (event.target !== productDesc || event.propertyName !== 'max-height') return;
      productDesc.removeEventListener('transitionend', onEnd);
      finish();
    };

    productDesc.addEventListener('transitionend', onEnd);
    // Fallback if transitionend doesn't fire.
    setTimeout(() => {
      if (productDescBlock.dataset.animating === 'true') {
        productDesc.removeEventListener('transitionend', onEnd);
        finish();
      }
    }, 450);
  }

  /**
   * @param {HTMLElement} desc
   */
  #descriptionCollapsedHeight(desc) {
    const styles = getComputedStyle(desc);
    const fontSize = Number.parseFloat(styles.fontSize) || 15;
    const lineHeight =
      styles.lineHeight === 'normal' ? fontSize * 1.75 : Number.parseFloat(styles.lineHeight) || fontSize * 1.75;
    return lineHeight * 3;
  }

  /**
   * @param {string} text
   */
  #setDescription(text) {
    const { productDesc, productDescBlock, descToggle } = this.refs;
    if (!(productDesc instanceof HTMLElement) || !(productDescBlock instanceof HTMLElement)) return;

    const value = String(text || '').trim();
    productDesc.textContent = value;
    productDesc.style.maxHeight = '';
    productDescBlock.hidden = !value;
    productDescBlock.classList.remove('is-expanded');
    delete productDescBlock.dataset.animating;

    if (!(descToggle instanceof HTMLElement)) return;

    descToggle.hidden = true;
    descToggle.textContent = this.dataset.moreLabel || 'More';
    descToggle.setAttribute('aria-expanded', 'false');

    if (!value) return;

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const overflows = productDesc.scrollHeight > productDesc.clientHeight + 1;
        descToggle.hidden = !overflows;
      });
    });
  }

  selectAnswer(event) {
    const answer = event.target instanceof Element ? event.target.closest('[data-quiz-answer]') : null;
    const question = answer?.closest('[data-quiz-question]');
    if (!answer || !question) return;

    this.#pick(question, answer);
    this.#syncNavState();
    this.#persistState();

    const select = answer.closest('[data-quiz-select]');
    if (select instanceof HTMLElement) {
      this.#setSelectOpen(select, false);
      const trigger = select.querySelector('[data-quiz-select-trigger]');
      if (trigger instanceof HTMLElement) trigger.focus();
    }
  }

  updateRange(event) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'range') return;

    const range = input.closest('[data-quiz-range]');
    const question = input.closest('[data-quiz-question]');
    if (!(range instanceof HTMLElement) || !(question instanceof HTMLElement)) return;

    this.#syncRange(question, range, input);
    this.#syncNavState();
    this.#persistState();
  }

  toggleSelect(event) {
    const select = event.target instanceof Element ? event.target.closest('[data-quiz-select]') : null;
    if (!(select instanceof HTMLElement)) return;

    this.#setSelectOpen(select, select.dataset.open !== 'true');
  }

  get #steps() {
    const { steps } = this.refs;
    return Array.isArray(steps) && steps.length ? steps : [...this.querySelectorAll('[data-quiz-step]')];
  }

  get #duration() {
    if (prefersReducedMotion() || this.dataset.animationStyle === 'none') return 0;
    return Number(this.dataset.transitionDuration) || 0;
  }

  get #storageKey() {
    return `shopify-quiz:${this.dataset.quizId || 'default'}`;
  }

  async #go(index) {
    const steps = this.#steps;
    const next = steps[index];
    if (this.#busy || !next || index === this.#index) return;

    const prev = steps[this.#index];
    const ms = this.#duration;
    const dir = index > this.#index ? 'forward' : 'backward';

    this.#busy = true;
    this.#closeSelects();
    this.#index = index;
    this.#paint(true);

    if (isMobileBreakpoint()) {
      this.#scrollToView(this);
    }

    prev?.classList.add(`quiz__step--leave-${dir}`);
    if (ms) await sleep(ms);

    prev?.classList.remove('quiz__step--active', `quiz__step--leave-${dir}`);
    if (prev) prev.hidden = true;

    next.hidden = false;
    next.classList.add('quiz__step--active', `quiz__step--enter-${dir}`);
    void next.offsetWidth;
    next.classList.remove(`quiz__step--enter-${dir}`);
    this.#paint();
    if (ms) await sleep(ms);

    this.#busy = false;
    this.#persistState();
  }

  #show(index) {
    const steps = this.#steps;
    if (!steps.length) return;

    this.#index = Math.max(0, Math.min(index, steps.length - 1));
    this.#setFlowVisible(true);

    for (const [i, step] of steps.entries()) {
      const on = i === this.#index;
      step.hidden = !on;
      step.classList.toggle('quiz__step--active', on);
      step.classList.remove(
        'quiz__step--leave-forward',
        'quiz__step--leave-backward',
        'quiz__step--enter-forward',
        'quiz__step--enter-backward'
      );
    }

    this.#paint();
  }

  /**
   * @param {boolean} [hideOnly]
   */
  #paint(hideOnly = false) {
    const steps = this.#steps;
    const { previousButton, nextButton, progressLabel, progressPercentage, progressFill } = this.refs;
    const i = this.#index;
    if (!steps.length || this.#showingResults || !this.#flowVisible) return;

    if (previousButton) {
      if (i === 0) previousButton.hidden = true;
      else if (!hideOnly) previousButton.hidden = false;
    }

    if (nextButton && !hideOnly) {
      nextButton.hidden = false;
      const isLast = i === steps.length - 1;
      const nextLabel = nextButton.dataset.nextLabel || nextButton.textContent || '';
      const resultsLabel = nextButton.dataset.resultsLabel || nextLabel;
      if (!nextButton.dataset.nextLabel) nextButton.dataset.nextLabel = nextLabel.trim();
      nextButton.textContent = isLast ? resultsLabel : nextButton.dataset.nextLabel;
    }

    if (hideOnly) return;

    const pct = Math.round(((i + 1) / steps.length) * 100);

    if (progressLabel) {
      progressLabel.textContent = (progressLabel.dataset.template || '')
        .replace('[current]', String(i + 1))
        .replace('[total]', String(steps.length));
    }

    if (progressPercentage) progressPercentage.textContent = `${pct}%`;

    if (progressFill) {
      progressFill.style.setProperty('--quiz-progress', String(pct / 100));
      progressFill.parentElement?.setAttribute('aria-valuenow', String(pct));
    }

    this.#syncNavState();
  }

  #syncNavState() {
    const { nextButton } = this.refs;
    if (!(nextButton instanceof HTMLButtonElement) || this.#showingResults) return;

    const complete = this.#isStepComplete() || Boolean(window.Shopify?.designMode);
    nextButton.disabled = !complete;
    nextButton.setAttribute('aria-disabled', complete ? 'false' : 'true');
    nextButton.classList.toggle('is-disabled', !complete);
  }

  #isStepComplete() {
    const step = this.#steps[this.#index];
    if (!(step instanceof HTMLElement)) return false;

    const questions = step.querySelectorAll('[data-quiz-question]');
    if (!questions.length) return true;

    for (const question of questions) {
      if (!(question instanceof HTMLElement)) continue;
      if (question.dataset.questionType === 'range') continue;
      if (!question.querySelector('[data-quiz-answer][aria-pressed="true"]')) return false;
    }

    return true;
  }

  async #finish() {
    if (this.#busy) return;

    this.#busy = true;
    this.#closeSelects();
    this.#setFlowVisible(false);

    const criteria = this.#collectCriteria();
    const matches = filterProducts(this.#getProducts(), criteria);

    await this.#runLoading();

    this.#renderResults(criteria, matches);
    this.#showingResults = true;
    this.#setResultsVisible(true);
    this.#persistState();
    this.#busy = false;

    const { results } = this.refs;
    this.#scrollToView(results instanceof HTMLElement ? results : this);
  }

  #scrollToView(target) {
    requestAnimationFrame(() => {
      target.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  }

  async #runLoading() {
    const { loading, loadingText, loadingFill } = this.refs;
    if (!(loading instanceof HTMLElement)) return;

    const messages = [
      loading.getAttribute('data-loading-1'),
      loading.getAttribute('data-loading-2'),
      loading.getAttribute('data-loading-3'),
      loading.getAttribute('data-loading-4'),
    ].filter(Boolean);

    const messageIntervalMs = 650;
    const durationMs = Math.max(messageIntervalMs * Math.max(messages.length - 1, 1), 2000);

    this.#clearLoadingTimer();
    this.#setLoadingVisible(true);

    if (loadingText instanceof HTMLElement && messages[0]) {
      loadingText.textContent = messages[0];
    }

    if (loadingFill instanceof HTMLElement) {
      loadingFill.style.transition = 'none';
      loadingFill.style.width = '0%';
    }

    // Wait one frame so display/opacity and width:0 paint before animating.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    loading.classList.add('is-ready');

    if (prefersReducedMotion()) {
      if (loadingFill instanceof HTMLElement) loadingFill.style.width = '100%';
      await sleep(200);
      await this.#hideLoading();
      return;
    }

    if (loadingFill instanceof HTMLElement) {
      loadingFill.style.transition = `width ${durationMs}ms linear`;
      loadingFill.style.width = '100%';
    }

    let messageIndex = 0;
    if (messages.length > 1 && loadingText instanceof HTMLElement) {
      this.#loadingInterval = setInterval(() => {
        messageIndex += 1;
        if (messageIndex < messages.length) {
          loadingText.textContent = messages[messageIndex];
        } else {
          this.#clearLoadingTimer();
        }
      }, messageIntervalMs);
    }

    await sleep(durationMs);
    await this.#hideLoading();
  }

  async #hideLoading() {
    this.#clearLoadingTimer();

    const { loading, loadingFill } = this.refs;
    if (!(loading instanceof HTMLElement)) return;

    loading.classList.remove('is-ready');

    if (!prefersReducedMotion()) await sleep(260);

    loading.hidden = true;
    loading.classList.remove('is-visible');

    if (loadingFill instanceof HTMLElement) {
      loadingFill.style.transition = 'none';
      loadingFill.style.width = '0%';
    }
  }

  #clearLoadingTimer() {
    if (this.#loadingInterval != null) {
      clearInterval(this.#loadingInterval);
      this.#loadingInterval = null;
    }
  }

  #getProducts() {
    if (this.#products) return this.#products;

    const node = this.querySelector('[data-quiz-products]');
    if (!(node instanceof HTMLScriptElement)) {
      this.#products = [];
      return this.#products;
    }

    try {
      const parsed = JSON.parse(node.textContent || '[]');
      this.#products = Array.isArray(parsed) ? parsed : [];
    } catch {
      this.#products = [];
    }

    return this.#products;
  }

  #collectCriteria() {
    /** @type {import('@theme/quiz-filter').QuizCriterion[]} */
    const criteria = [];

    for (const question of this.querySelectorAll('[data-quiz-question]')) {
      if (!(question instanceof HTMLElement)) continue;

      const filterBy = /** @type {'tag'|'option'|'product_type'|'price'} */ (question.dataset.filterBy || 'tag');
      const label =
        question.querySelector('.quiz-question__title')?.textContent?.trim() ||
        question.getAttribute('data-question-id') ||
        '';

      if (question.dataset.questionType === 'range') {
        const range = question.querySelector('[data-quiz-range]');
        const min = Number(question.dataset.selectedMin);
        const max = Number(question.dataset.selectedMax);
        const fromText = range?.querySelector('[data-quiz-range-from]')?.textContent?.trim() || String(min);
        const toText = range?.querySelector('[data-quiz-range-to]')?.textContent?.trim() || String(max);

        criteria.push({
          filterBy: 'price',
          min,
          max,
          currencyDigits: Number(range instanceof HTMLElement ? range.dataset.currencyDigits ?? '2' : '2'),
          label,
          displayValue: `${fromText} – ${toText}`,
          priority: question.dataset.priority === 'true',
        });
        continue;
      }

      const selected = question.querySelector('[data-quiz-answer][aria-pressed="true"]');
      if (!(selected instanceof HTMLElement)) continue;

      criteria.push({
        filterBy,
        value: selected.getAttribute('data-value') || '',
        label,
        displayValue: selected.getAttribute('data-label') || selected.getAttribute('data-value') || '',
        priority: question.dataset.priority === 'true',
      });
    }

    return criteria;
  }

  /**
   * @param {import('@theme/quiz-filter').QuizCriterion[]} criteria
   * @param {import('@theme/quiz-filter').QuizProduct[]} matches
   */
  #renderResults(criteria, matches) {
    const {
      answersList,
      productName,
      productPrice,
      productStage,
      productActions,
      alsoMatched,
      alsoStrip,
      resultsEmpty,
      resultsContent,
    } = this.refs;

    if (answersList instanceof HTMLElement) {
      answersList.replaceChildren();
      for (const criterion of criteria) {
        const chip = document.createElement('span');
        chip.className = 'quiz-results__chip';
        const label = criterion.label || '';
        const value = criterion.displayValue || '—';
        chip.append(document.createTextNode(label ? `${label} ` : ''));
        const bold = document.createElement('b');
        bold.textContent = value;
        chip.append(bold);
        answersList.appendChild(chip);
      }
    }

    const top = matches[0] || null;
    const hasMatch = Boolean(top);

    if (resultsContent instanceof HTMLElement) resultsContent.hidden = !hasMatch;
    if (resultsEmpty instanceof HTMLElement) resultsEmpty.hidden = hasMatch;

    if (!top) {
      if (productName instanceof HTMLElement) productName.textContent = '';
      if (productPrice instanceof HTMLElement) productPrice.textContent = '';
      if (productStage instanceof HTMLElement) productStage.replaceChildren();
      this.#setDescription('');
      if (productActions instanceof HTMLElement) productActions.replaceChildren();
      if (alsoMatched instanceof HTMLElement) alsoMatched.hidden = true;
      if (alsoStrip instanceof HTMLElement) alsoStrip.replaceChildren();
      return;
    }

    if (productName instanceof HTMLElement) productName.textContent = top.title;
    if (productPrice instanceof HTMLElement) {
      productPrice.textContent = top.price || '';
      productPrice.hidden = !top.price;
    }

    if (productStage instanceof HTMLElement) {
      productStage.replaceChildren();
      if (top.image) {
        const img = document.createElement('img');
        img.className = 'quiz-results__image';
        img.src = top.image;
        img.alt = top.title;
        img.loading = 'lazy';
        img.width = 900;
        img.height = 900;
        productStage.appendChild(img);
      }
    }

    this.#setDescription(top.description || '');

    if (productActions instanceof HTMLElement) {
      productActions.replaceChildren();

      const primary = document.createElement('a');
      primary.className = 'quiz-results__cta quiz-results__cta--primary';
      primary.href = top.url;
      primary.textContent = this.dataset.viewProductLabel || 'View product';
      productActions.appendChild(primary);

      if (this.dataset.collectionUrl) {
        const secondary = document.createElement('a');
        secondary.className = 'quiz-results__cta quiz-results__cta--secondary';
        secondary.href = this.dataset.collectionUrl;
        secondary.textContent = this.dataset.shopCollectionLabel || 'Shop collection';
        productActions.appendChild(secondary);
      }
    }

    const alternates = matches.slice(1, 4);
    if (alsoMatched instanceof HTMLElement) alsoMatched.hidden = alternates.length === 0;

    if (alsoStrip instanceof HTMLElement) {
      alsoStrip.replaceChildren();
      for (const product of alternates) {
        const card = document.createElement('a');
        card.className = 'quiz-results__strip-card';
        card.href = product.url;

        const media = document.createElement('div');
        media.className = 'quiz-results__strip-media';
        if (product.image) {
          const img = document.createElement('img');
          img.className = 'quiz-results__strip-image';
          img.src = product.image;
          img.alt = product.title;
          img.loading = 'lazy';
          img.width = 320;
          img.height = 380;
          media.appendChild(img);
        }
        card.appendChild(media);

        const name = document.createElement('p');
        name.className = 'quiz-results__strip-name';
        name.textContent = product.title;
        card.appendChild(name);

        if (product.price) {
          const price = document.createElement('p');
          price.className = 'quiz-results__strip-price';
          price.textContent = product.price;
          card.appendChild(price);
        }

        alsoStrip.appendChild(card);
      }
    }
  }

  #resetAnswers() {
    for (const answer of this.querySelectorAll('[data-quiz-answer][aria-pressed="true"]')) {
      answer.setAttribute('aria-pressed', 'false');
    }

    for (const select of this.querySelectorAll('[data-quiz-select]')) {
      const label = select.querySelector('[data-quiz-select-label]');
      if (label) label.textContent = this.dataset.selectPlaceholder || label.textContent;
    }

    for (const range of this.querySelectorAll('[data-quiz-range]')) {
      if (!(range instanceof HTMLElement)) continue;
      const question = range.closest('[data-quiz-question]');
      const minInput = range.querySelector('[data-quiz-range-min]');
      const maxInput = range.querySelector('[data-quiz-range-max]');
      if (!(minInput instanceof HTMLInputElement) || !(maxInput instanceof HTMLInputElement)) continue;

      minInput.value = minInput.min;
      maxInput.value = maxInput.max;
      if (question instanceof HTMLElement) this.#syncRange(question, range);
    }
  }

  /** @returns {boolean} */
  #restoreState() {
    if (window.Shopify?.designMode) return false;

    const state = this.#readState();
    if (!state) return false;

    this.#applySavedAnswers(state.answers);
    this.#applyDefaults();

    const stepCount = this.#steps.length;
    const stepIndex = Math.max(0, Math.min(Number(state.stepIndex) || 0, Math.max(stepCount - 1, 0)));

    if (state.view === 'results') {
      this.#index = stepIndex;
      this.#setFlowVisible(false);
      const criteria = this.#collectCriteria();
      const matches = filterProducts(this.#getProducts(), criteria);
      this.#renderResults(criteria, matches);
      this.#showingResults = true;
      this.#setResultsVisible(true);
      return true;
    }

    this.#show(stepIndex);
    return true;
  }

  #persistState() {
    if (window.Shopify?.designMode) return;

    /** @type {Record<string, QuizSavedAnswer>} */
    const answers = {};

    for (const question of this.querySelectorAll('[data-quiz-question]')) {
      if (!(question instanceof HTMLElement)) continue;
      const id = question.dataset.questionId;
      if (!id) continue;

      if (question.dataset.questionType === 'range') {
        answers[id] = {
          type: 'range',
          min: Number(question.dataset.selectedMin),
          max: Number(question.dataset.selectedMax),
        };
        continue;
      }

      const selected = question.querySelector('[data-quiz-answer][aria-pressed="true"]');
      if (!(selected instanceof HTMLElement)) continue;

      answers[id] = {
        type: 'choice',
        value: selected.getAttribute('data-value') || '',
      };
    }

    /** @type {QuizSavedState} */
    const payload = {
      version: 1,
      stepIndex: this.#index,
      view: this.#showingResults ? 'results' : 'flow',
      answers,
    };

    try {
      localStorage.setItem(this.#storageKey, JSON.stringify(payload));
    } catch {
      // Ignore quota / private mode failures.
    }
  }

  #clearState() {
    try {
      localStorage.removeItem(this.#storageKey);
    } catch {
      // Ignore storage failures.
    }
  }

  /** @returns {QuizSavedState|null} */
  #readState() {
    try {
      const raw = localStorage.getItem(this.#storageKey);
      if (!raw) return null;

      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return null;
      if (!parsed.answers || typeof parsed.answers !== 'object') return null;

      return /** @type {QuizSavedState} */ (parsed);
    } catch {
      return null;
    }
  }

  /**
   * @param {Record<string, QuizSavedAnswer>} answers
   */
  #applySavedAnswers(answers) {
    if (!answers) return;

    for (const question of this.querySelectorAll('[data-quiz-question]')) {
      if (!(question instanceof HTMLElement)) continue;

      const id = question.dataset.questionId;
      if (!id) continue;

      const saved = answers[id];
      if (!saved) continue;

      if (saved.type === 'range' && question.dataset.questionType === 'range') {
        const range = question.querySelector('[data-quiz-range]');
        const minInput = range?.querySelector('[data-quiz-range-min]');
        const maxInput = range?.querySelector('[data-quiz-range-max]');
        if (
          !(range instanceof HTMLElement) ||
          !(minInput instanceof HTMLInputElement) ||
          !(maxInput instanceof HTMLInputElement)
        ) {
          continue;
        }

        minInput.value = String(saved.min);
        maxInput.value = String(saved.max);
        this.#syncRange(question, range);
        continue;
      }

      if (saved.type === 'choice') {
        const answer = [...question.querySelectorAll('[data-quiz-answer]')].find(
          (el) => el.getAttribute('data-value') === saved.value
        );
        if (answer) this.#pick(question, answer);
      }
    }
  }

  #setFlowVisible(visible) {
    this.#flowVisible = visible;

    const { stage, progress, nav } = this.refs;
    if (stage instanceof HTMLElement) stage.hidden = !visible;
    if (progress instanceof HTMLElement) progress.hidden = !visible;
    if (nav instanceof HTMLElement) nav.hidden = !visible;

    this.classList.toggle('quiz--flow-hidden', !visible);
  }

  #setLoadingVisible(visible) {
    const { loading, loadingFill } = this.refs;
    if (!(loading instanceof HTMLElement)) return;

    if (!visible) {
      this.#clearLoadingTimer();
      loading.classList.remove('is-ready', 'is-visible');
      loading.hidden = true;
      if (loadingFill instanceof HTMLElement) {
        loadingFill.style.transition = 'none';
        loadingFill.style.width = '0%';
      }
      return;
    }

    loading.hidden = false;
    loading.classList.add('is-visible');
    loading.classList.remove('is-ready');
  }

  #setResultsVisible(visible) {
    const { results } = this.refs;
    if (!(results instanceof HTMLElement)) return;

    if (!visible) {
      results.classList.remove('is-ready', 'is-visible');
      results.hidden = true;
      return;
    }

    results.hidden = false;
    results.classList.add('is-visible');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        results.classList.add('is-ready');
      });
    });
  }

  #layoutSteps() {
    for (const step of this.#steps) {
      if (!(step instanceof HTMLElement)) continue;

      const content = step.querySelector('[data-quiz-step-content]');
      if (!(content instanceof HTMLElement)) continue;
      if (!content.classList.contains('quiz__step-content--column')) continue;
      if (content.classList.contains('quiz__step-content--has-media')) continue;

      const children = [...content.children].filter((child) => child instanceof HTMLElement);
      const questions = children.filter((child) => child.classList.contains('quiz-question'));
      const media = children.filter((child) => !child.classList.contains('quiz-question'));
      if (!questions.length || !media.length) continue;

      const questionsWrap = document.createElement('div');
      questionsWrap.className = 'quiz__step-questions';
      const mediaWrap = document.createElement('div');
      mediaWrap.className = 'quiz__step-media';

      for (const question of questions) questionsWrap.append(question);
      for (const item of media) mediaWrap.append(item);

      content.append(questionsWrap, mediaWrap);
      content.classList.add('quiz__step-content--has-media');
    }
  }

  #applyDefaults() {
    for (const question of this.querySelectorAll('[data-quiz-question][data-default-value]')) {
      if (question.querySelector('[data-quiz-answer][aria-pressed="true"]')) continue;

      const value = question.getAttribute('data-default-value');
      const answer = [...question.querySelectorAll('[data-quiz-answer]')].find(
        (el) => el.getAttribute('data-value') === value
      );

      if (answer) this.#pick(question, answer);
    }

    for (const range of this.querySelectorAll('[data-quiz-range]')) {
      if (!(range instanceof HTMLElement)) continue;
      const question = range.closest('[data-quiz-question]');
      if (question instanceof HTMLElement) this.#syncRange(question, range);
    }
  }

  #syncRange(question, range, activeInput) {
    const minInput = range.querySelector('[data-quiz-range-min]');
    const maxInput = range.querySelector('[data-quiz-range-max]');
    if (!(minInput instanceof HTMLInputElement) || !(maxInput instanceof HTMLInputElement)) return;

    let from = Number(minInput.value);
    let to = Number(maxInput.value);

    if (activeInput === minInput && from > to) {
      from = to;
      minInput.value = String(from);
    } else if (activeInput === maxInput && to < from) {
      to = from;
      maxInput.value = String(to);
    }

    question.setAttribute('data-selected-min', String(from));
    question.setAttribute('data-selected-max', String(to));
    minInput.setAttribute('aria-valuenow', String(from));
    maxInput.setAttribute('aria-valuenow', String(to));

    const fromOutput = range.querySelector('[data-quiz-range-from]');
    const toOutput = range.querySelector('[data-quiz-range-to]');
    if (fromOutput) fromOutput.textContent = this.#formatRangeValue(from, range);
    if (toOutput) toOutput.textContent = this.#formatRangeValue(to, range);

    const boundMin = Number(minInput.min);
    const boundMax = Number(minInput.max);
    const span = boundMax - boundMin;
    const fromPct = span === 0 ? 0 : ((from - boundMin) / span) * 100;
    const toPct = span === 0 ? 100 : ((to - boundMin) / span) * 100;

    const fill = range.querySelector('[data-quiz-range-fill]');
    if (fill instanceof HTMLElement) {
      fill.style.left = `${fromPct}%`;
      fill.style.width = `${Math.max(0, toPct - fromPct)}%`;
    }

    minInput.classList.toggle('is-active', activeInput === minInput);
    maxInput.classList.toggle('is-active', activeInput === maxInput || activeInput == null);
  }

  /**
   * @param {number} value
   * @param {HTMLElement} range
   */
  #formatRangeValue(value, range) {
    if (range.dataset.format !== 'price') return String(value);

    const currency = range.dataset.currency || 'USD';
    const format = range.dataset.moneyFormat || '{{amount}}';
    const digits = Number(range.dataset.currencyDigits ?? '2');
    const minor = Math.round(value * 10 ** digits);

    return formatMoney(minor, format, currency);
  }

  #pick(question, answer) {
    for (const el of question.querySelectorAll('[data-quiz-answer]')) {
      el.setAttribute('aria-pressed', el === answer ? 'true' : 'false');
    }

    const select = question.querySelector('[data-quiz-select]');
    const label = select?.querySelector('[data-quiz-select-label]');
    if (label) label.textContent = answer.getAttribute('data-label') || answer.getAttribute('data-value') || '';
  }

  #setSelectOpen(select, open) {
    const trigger = select.querySelector('[data-quiz-select-trigger]');
    const list = select.querySelector('[data-quiz-select-list]');
    if (!(trigger instanceof HTMLElement) || !(list instanceof HTMLElement)) return;

    if (open) this.#closeSelects(select);

    select.dataset.open = open ? 'true' : 'false';
    trigger.setAttribute('aria-expanded', open ? 'true' : 'false');

    if (open) {
      list.hidden = false;
      void list.offsetWidth;
      list.classList.add('is-open');
      document.addEventListener('click', this.#onDocClick);
      document.addEventListener('keydown', this.#onDocKey);
    } else {
      list.classList.remove('is-open');
      const ms = Number(this.dataset.transitionDuration) || 200;
      setTimeout(() => {
        if (select.dataset.open !== 'true') list.hidden = true;
      }, prefersReducedMotion() ? 0 : ms);

      if (!this.querySelector('[data-quiz-select][data-open="true"]')) {
        document.removeEventListener('click', this.#onDocClick);
        document.removeEventListener('keydown', this.#onDocKey);
      }
    }
  }

  #closeSelects(except) {
    for (const select of this.querySelectorAll('[data-quiz-select][data-open="true"]')) {
      if (select !== except && select instanceof HTMLElement) this.#setSelectOpen(select, false);
    }
  }

  #onDocClick = (event) => {
    for (const select of this.querySelectorAll('[data-quiz-select][data-open="true"]')) {
      if (select instanceof HTMLElement && isClickedOutside(event, select)) {
        this.#setSelectOpen(select, false);
      }
    }
  };

  #onDocKey = (event) => {
    if (event.key !== 'Escape') return;

    const open = this.querySelector('[data-quiz-select][data-open="true"]');
    if (!(open instanceof HTMLElement)) return;

    event.preventDefault();
    this.#setSelectOpen(open, false);
    const trigger = open.querySelector('[data-quiz-select-trigger]');
    if (trigger instanceof HTMLElement) trigger.focus();
  };

  #onBlockSelect = (event) => {
    if (!(event.target instanceof Element) || !this.contains(event.target)) return;

    const step = event.target.closest('[data-quiz-step]');
    if (!step) return;

    this.#clearLoadingTimer();
    this.#showingResults = false;
    this.#setResultsVisible(false);
    this.#setLoadingVisible(false);

    const index = this.#steps.indexOf(/** @type {HTMLElement} */ (step));
    if (index >= 0) this.#show(index);
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

if (!customElements.get('quiz-component')) {
  customElements.define('quiz-component', QuizComponent);
}
