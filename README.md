# Shopify Showcase

Horizon-based Shopify theme with custom Online Store 2.0 sections built for portfolio demos.

## Custom sections

### Product Quiz

Multi-step quiz that recommends products from a merchant-selected collection.

Shoppers answer questions step by step; results show a top pick plus related matches. Merchants configure everything in the theme editor — no app required.

- **Page:** [https://custom-sections-it.myshopify.com/pages/quiz](https://custom-sections-it.myshopify.com/pages/quiz)
- **Password:** shaoru

**Highlights**

- Nested blocks: `Step` → `Question` → `Answer`
- Question types: buttons, buttons with images, swatches, select, price range
- Filtering by tag, product option, product type, or price
- Optional priority filter (required match for top pick and recommendations)
- Progress bar, step persistence, loading state, results UI

**Key files**

```text
sections/quiz.liquid
blocks/_quiz-step.liquid
blocks/_quiz-question.liquid
blocks/_quiz-answer.liquid
assets/quiz.js
assets/quiz-filter.js
templates/page.quiz.json
```
