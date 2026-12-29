# Conformance adapter for the C++ SDK.
#   cmake -B build -DSDK_CPP_DIR=~/src/sdk-cpp && cmake --build build
#   SDK_CPP_ADAPTER=build/droidhub_cpp_adapter node harness/run.mjs
cmake_minimum_required(VERSION 3.20)
project(droidhub_cpp_adapter LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 17)
if(NOT SDK_CPP_DIR)
  message(FATAL_ERROR "Pass -DSDK_CPP_DIR=<a checkout of droidhub-oss/sdk-cpp>")
endif()
set(DROIDHUB_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(DROIDHUB_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
add_subdirectory(${SDK_CPP_DIR} sdk-cpp)
add_executable(droidhub_cpp_adapter adapter.cpp)
target_link_libraries(droidhub_cpp_adapter PRIVATE DroidHub::droidhub)
