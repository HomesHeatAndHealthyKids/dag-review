def validate_layer_structure(node_info):
    """
    Validates that every node has an integer layer and that layer indices are
    continuous and start at 0.
    """
    missing_keys = []
    invalid_types = []
    found_layers = []

    for node_id, data in node_info.items():
        if 'layer' not in data:
            missing_keys.append(node_id)
        else:
            layer_val = data['layer']
            if not isinstance(layer_val, int) or isinstance(layer_val, bool):
                invalid_types.append(node_id)
            else:
                found_layers.append(layer_val)

    if missing_keys or invalid_types:
        return {
            'valid': False,
            'missing_keys': missing_keys,
            'invalid_types': invalid_types,
            'missing_layers': [],
            'found_layers': sorted(list(set(found_layers)))
        }

    unique_layers = sorted(list(set(found_layers)))

    if not unique_layers:
        return {
            'valid': True,
            'missing_keys': [],
            'invalid_types': [],
            'missing_layers': [],
            'found_layers': []
        }

    if unique_layers[0] != 0:
        missing_seq = list(range(0, unique_layers[0]))
        return {
            'valid': False,
            'missing_keys': [],
            'invalid_types': [],
            'missing_layers': missing_seq,
            'found_layers': unique_layers
        }

    expected_seq = list(range(unique_layers[0], unique_layers[-1] + 1))
    missing_seq = [x for x in expected_seq if x not in unique_layers]
    is_continuous = len(missing_seq) == 0

    return {
        'valid': is_continuous and len(missing_keys) == 0 and len(invalid_types) == 0,
        'missing_keys': missing_keys,
        'invalid_types': invalid_types,
        'missing_layers': missing_seq,
        'found_layers': unique_layers
    }
