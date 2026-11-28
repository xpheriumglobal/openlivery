from app.services.guardrails import contains_promise, is_confused, is_start_message, is_stop_message

def test_stop_blocks():
    assert is_stop_message("STOP")
    assert is_stop_message("  pare ")
    assert is_stop_message("BASTA")
    assert is_stop_message("no quiero más mensajes")
    assert not is_stop_message("hola, quiero info")
    assert is_start_message("START")
    assert not is_start_message("STOP")

def test_promise_blocked():
    assert contains_promise("Te doy un descuento del 20%")[0]
    assert contains_promise("El precio es 500 pesos")[0]
    assert contains_promise("Te garantizo que llega mañana")[0]
    assert not contains_promise("¿Qué horario tienen?")[0]

def test_confusion():
    assert is_confused("No estoy seguro de eso")
    assert is_confused("No sé, déjame ver")
    assert is_confused("I don't know")
    assert not is_confused("Sí, tenemos stock")