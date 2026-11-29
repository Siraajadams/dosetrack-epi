-- DoseTrack EPI: session-end control; no product activation.
-- Corrected migration: persist session_end_at with the open-vial record.
-- Based on exported epi_open_vial(uuid) definition (CSV 46).
-- Apply in staging first. Back up the original RPC definition and grants.
BEGIN;

ALTER TABLE public.epi_open_vials
    ADD COLUMN IF NOT EXISTS session_end_at timestamptz;

CREATE OR REPLACE FUNCTION public.epi_open_vial_with_session(p_batch_id uuid, p_session_end_at timestamptz)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_batch record;
    v_product record;
    v_balance bigint;
    v_vial_id uuid;
    v_opened_at timestamptz;
    v_discard_at timestamptz;

BEGIN

    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    -- Lock batch to prevent concurrent deductions
    SELECT *
    INTO v_batch
    FROM public.epi_stock_batches
    WHERE id = p_batch_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Stock batch not found';
    END IF;

    IF public.epi_has_access(v_batch.site_id)
       IS NOT TRUE THEN
        RAISE EXCEPTION 'Clinic access denied';
    END IF;

    SELECT *
    INTO v_product
    FROM public.epi_products
    WHERE id = v_batch.product_id
    FOR SHARE;

    IF v_product.active IS NOT TRUE THEN
        RAISE EXCEPTION 'Product is inactive';
    END IF;

    IF v_product.stock_unit <> 'vial'
       OR v_product.doses_per_unit <= 1 THEN
        RAISE EXCEPTION
            'Product is not a multi-dose vial';
    END IF;

    IF v_product.vial_rules_verified IS NOT TRUE
       OR v_product.open_vial_minutes IS NULL
       OR NULLIF(trim(
           v_product.vial_rules_reference
       ), '') IS NULL THEN

        RAISE EXCEPTION
            'Vaccine discard rules not verified';

    END IF;

    IF v_batch.expiry_date IS NULL
       OR v_batch.expiry_date <
          (now() AT TIME ZONE 'Africa/Johannesburg')::date
    THEN
        RAISE EXCEPTION 'Batch expired or expiry unknown';
    END IF;

    -- Calculate unopened stock
    SELECT COALESCE(
        SUM(
            CASE
                WHEN movement_type IN (
                    'opening',
                    'received',
                    'transfer_in'
                )
                THEN quantity

                WHEN movement_type IN (
                    'opened',
                    'used',
                    'wasted',
                    'transfer_out'
                )
                THEN -quantity

                ELSE 0
            END
        ), 0
    )
    INTO v_balance
    FROM public.epi_stock_movements
    WHERE batch_id = p_batch_id;

    IF v_balance < 1 THEN
        RAISE EXCEPTION 'Insufficient unopened stock';
    END IF;

    -- Recheck the time after acquiring locks.
    v_opened_at := clock_timestamp();

    IF v_batch.expiry_date <
       (v_opened_at AT TIME ZONE 'Africa/Johannesburg')::date THEN
        RAISE EXCEPTION 'Batch expired';
    END IF;

    IF v_product.open_vial_minutes <= 0 THEN
        RAISE EXCEPTION 'Invalid verified discard duration';
    END IF;

    -- Session-bound products: a same-day, future session end is mandatory.
    IF v_product.icn IN ('3201252', '3203220') THEN
        IF p_session_end_at IS NULL THEN
            RAISE EXCEPTION 'Immunisation session end required';
        END IF;
        IF (p_session_end_at AT TIME ZONE 'Africa/Johannesburg')::date
           IS DISTINCT FROM
           (v_opened_at AT TIME ZONE 'Africa/Johannesburg')::date THEN
            RAISE EXCEPTION 'Session end must be on the same local date';
        END IF;
    END IF;

    IF p_session_end_at IS NOT NULL
       AND p_session_end_at <= v_opened_at THEN
        RAISE EXCEPTION 'Session end must be in the future';
    END IF;

    -- Calculate maximum discard deadline
    v_discard_at := LEAST(
        v_opened_at + make_interval(
            mins => v_product.open_vial_minutes
        ),
        (
            (v_batch.expiry_date + 1)::timestamp
            AT TIME ZONE 'Africa/Johannesburg'
        )
    );

    IF p_session_end_at IS NOT NULL THEN
        v_discard_at := LEAST(v_discard_at, p_session_end_at);
    END IF;

    IF v_product.icn IN ('3201252', '3203220') THEN
        v_discard_at := LEAST(v_discard_at,
                              v_opened_at + interval '6 hours');
    ELSIF v_product.icn = '3203131' THEN
        v_discard_at := LEAST(v_discard_at,
                              v_opened_at + interval '28 days');
    END IF;

    -- Create open-vial record
    INSERT INTO public.epi_open_vials (
        site_id,
        product_id,
        batch_id,
        total_doses,
        opened_at,
        session_end_at,
        discard_at,
        opened_by,
        status
    )
    VALUES (
        v_batch.site_id,
        v_batch.product_id,
        p_batch_id,
        v_product.doses_per_unit,
        v_opened_at,
        p_session_end_at,
        v_discard_at,
        auth.uid(),
        'OPEN'
    )
    RETURNING id INTO v_vial_id;

    -- Deduct one unopened vial
    INSERT INTO public.epi_stock_movements (
        site_id,
        product_id,
        batch_id,
        movement_type,
        quantity,
        created_by,
        reference,
        reason
    )
    VALUES (
        v_batch.site_id,
        v_batch.product_id,
        p_batch_id,
        'opened',
        1,
        auth.uid(),
        v_vial_id::text,
        'Multi-dose vial opened'
    );

    RETURN v_vial_id;

END;
$function$;

-- Existing callers remain compatible, but session-bound vaccines cannot
-- be opened without the mandatory session-end timestamp.
CREATE OR REPLACE FUNCTION public.epi_open_vial(p_batch_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
    RETURN public.epi_open_vial_with_session(p_batch_id, NULL::timestamptz);
END;
$function$;

REVOKE ALL ON FUNCTION public.epi_open_vial_with_session(uuid,timestamptz)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.epi_open_vial_with_session(uuid,timestamptz)
TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Read-only verification.
SELECT icn, name, active, vial_rules_verified, open_vial_minutes
FROM public.epi_products
WHERE icn IN ('3201252','3203220','3203131')
ORDER BY name;

-- Confirm that both the dashboard column and the new RPC exist.
SELECT
  EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'epi_open_vials'
          AND column_name = 'session_end_at'
          AND data_type = 'timestamp with time zone') AS session_column_ready,
  to_regprocedure('public.epi_open_vial_with_session(uuid,timestamptz)')
      IS NOT NULL AS session_function_ready;
