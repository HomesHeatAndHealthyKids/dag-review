import unittest

from scripts.graph_validation import validate_layer_structure


class ValidateLayerStructureTests(unittest.TestCase):
    def test_contiguous_integer_layers_are_valid(self):
        result = validate_layer_structure({
            'A': {'layer': 0},
            'B': {'layer': 1},
            'C': {'layer': 1},
            'D': {'layer': 2},
        })

        self.assertTrue(result['valid'])
        self.assertEqual(result['found_layers'], [0, 1, 2])

    def test_missing_layer_index_is_reported(self):
        result = validate_layer_structure({
            'A': {'layer': 0},
            'B': {'layer': 2},
        })

        self.assertFalse(result['valid'])
        self.assertEqual(result['missing_layers'], [1])

    def test_boolean_layer_is_not_accepted_as_integer(self):
        result = validate_layer_structure({
            'A': {'layer': True},
            'B': {'layer': 1},
        })

        self.assertFalse(result['valid'])
        self.assertEqual(result['invalid_types'], ['A'])
        self.assertEqual(result['found_layers'], [1])

    def test_missing_layer_key_is_reported(self):
        result = validate_layer_structure({
            'A': {'layer': 0},
            'B': {},
        })

        self.assertFalse(result['valid'])
        self.assertEqual(result['missing_keys'], ['B'])


if __name__ == '__main__':
    unittest.main()
