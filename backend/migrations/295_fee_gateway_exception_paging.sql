CREATE INDEX fee_gateway_orders_exception_page
  ON fee_gateway_orders (school_id, created_at DESC, id DESC)
  WHERE state = 'review_required';
