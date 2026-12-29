// Conformance adapter for the DroidHub C++ SDK: runs one action and prints its outcome as one JSON line.
//   droidhub_cpp_adapter '<action json>'   (the same actions and outcomes as adapters/js.mjs)
#include <droidhub/droidhub.h>

#include <iostream>

using droidhub::Json;

int main(int argc, char** argv) {
  Json out;
  try {
    Json action = Json::parse(argc > 1 ? argv[1] : "{}");
    const std::string op = action.value("op", "");
    droidhub::ClientOptions options;
    options.baseUrl = action.value("baseUrl", "");
    if (action.contains("timeoutMs") && action["timeoutMs"].is_number()) options.timeoutSeconds = action["timeoutMs"].get<double>() / 1000;
    droidhub::DroidHub dh(action.value("key", ""), options);
    droidhub::ConnectOptions join;
    if (action.contains("identity") && action["identity"].is_string()) join.identity = action["identity"].get<std::string>();
    Json value = nullptr;
    if (op == "construct") {
    } else if (op == "rooms.list") {
      value = dh.listRooms();
    } else if (op == "rooms.create") {
      value = dh.createRoom(action.value("name", "conformance"));
    } else if (op == "grant") {
      value = dh.room(action.value("room", "")).grant(join).raw;
    } else if (op == "connect") {
      value = dh.room(action.value("room", "")).connect(join)->identity();
    } else {
      std::cout << Json{{"ok", false}, {"code", "unsupported_op"}}.dump() << std::endl;
      return 0;
    }
    out = {{"ok", true}, {"value", value}};
  } catch (const droidhub::Error& e) {
    out = {{"ok", false},
           {"code", e.code()},
           {"status", e.status()},
           {"retryAfter", e.retryAfter() ? Json(*e.retryAfter()) : Json(nullptr)},
           {"requestId", e.requestId() ? Json(*e.requestId()) : Json(nullptr)}};
  } catch (const std::exception& e) {
    out = {{"ok", false}, {"code", "adapter_crash"}, {"message", e.what()}};
  }
  std::cout << out.dump() << std::endl;
  droidhub::shutdown();
  return 0;
}
