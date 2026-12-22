-- #1135: auth_collect_pairing() also returns the id of the account the pairing was approved for
-- (ADR 0002, section 6, "The account id"), with the state `ok` alone; every other state leaves it
-- null. It is read from the pairing's row, as the new device's account is, never from the caller.
--
-- Everything else is 0006's version, unchanged. The return type changes, which CREATE OR REPLACE
-- cannot do, so the function is dropped and created again in this one transaction, and its owner
-- and rights are set back exactly as 0003 set them: SECURITY DEFINER, the same search_path, owned
-- by player_auth, not executable by PUBLIC, executable by player_app (and so by player_owner, as a
-- member of player_auth). The arguments are the same and the new column is the last, so a server
-- of the version before, which asks for `state` and `email` by name, still works.

DROP FUNCTION player.auth_collect_pairing(bytea, bytea, player.client_info);

CREATE FUNCTION player.auth_collect_pairing(
  device_code_hash bytea, device_token_hash bytea, client player.client_info)
RETURNS TABLE (state text, email text, account_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, player, pg_temp
AS $$
DECLARE
  v_code     bytea := auth_collect_pairing.device_code_hash;
  v_token    bytea := auth_collect_pairing.device_token_hash;
  v_client   player.client_info := auth_collect_pairing.client;
  v_id       uuid;
  v_state    text;
  v_account  uuid;
  v_name     text;
  v_platform text;
  v_version  text;
  v_expires  timestamptz;
  v_polled   timestamptz;
  v_device   uuid;
  v_email    text;
BEGIN
  IF v_code IS NULL OR octet_length(v_code) <> 32
     OR v_token IS NULL OR octet_length(v_token) <> 32 THEN
    RAISE EXCEPTION 'auth_collect_pairing: bad arguments'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- The row lock makes the device code single use: a second poll waits and then finds no row.
  SELECT p.id, p.state, p.account_id, p.device_name, p.platform, p.version, p.expires_at,
         p.last_polled_at
    INTO v_id, v_state, v_account, v_name, v_platform, v_version, v_expires, v_polled
  FROM player.pairings p WHERE p.device_code_hash = v_code FOR UPDATE;
  IF v_id IS NULL OR v_expires <= now() THEN
    state := 'expired_token';
    RETURN NEXT;
    RETURN;
  END IF;
  -- One poll per 5 seconds per device code. A poll that came too soon is not counted as one.
  IF v_polled IS NOT NULL AND v_polled > now() - interval '5 seconds' THEN
    state := 'slow_down';
    RETURN NEXT;
    RETURN;
  END IF;
  IF v_state <> 'approved' THEN
    UPDATE player.pairings p SET last_polled_at = now() WHERE p.id = v_id;
    state := CASE v_state WHEN 'denied' THEN 'access_denied' ELSE 'authorization_pending' END;
    RETURN NEXT;
    RETURN;
  END IF;

  INSERT INTO player.devices (account_id, token_hash, name, platform, version)
  VALUES (v_account, v_token, v_name, v_platform, v_version)
  RETURNING id INTO v_device;
  DELETE FROM player.pairings p WHERE p.id = v_id;
  SELECT a.email INTO v_email FROM player.accounts a WHERE a.id = v_account;
  INSERT INTO player.audit_events
    (account_id, event, credential_kind, credential_id, client_network, client_family, detail)
  VALUES (v_account, 'device.created', 'device', v_device, (v_client).network,
          coalesce(left((v_client).family, 40), ''),
          jsonb_build_object('platform', v_platform, 'version', v_version));
  state := 'ok';
  email := v_email;
  account_id := v_account;
  RETURN NEXT;
END
$$;

-- Owner, PUBLIC and player_app, as 0003 set them.
GRANT CREATE ON SCHEMA player TO player_auth;
ALTER FUNCTION player.auth_collect_pairing(bytea, bytea, player.client_info)
  OWNER TO player_auth;
REVOKE CREATE ON SCHEMA player FROM player_auth;
REVOKE ALL ON FUNCTION player.auth_collect_pairing(bytea, bytea, player.client_info)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION player.auth_collect_pairing(bytea, bytea, player.client_info)
  TO player_app;
