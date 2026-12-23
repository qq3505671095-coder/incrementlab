import argparse
import sys

from . import pipeline


def main(argv=None):
    parser = argparse.ArgumentParser(prog="incrementlab", description="IncrementLab · Criteo uplift & top-K policy evaluation")
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ["download", "build", "models", "report", "test", "all"]:
        sub.add_parser(name)
    args = parser.parse_args(argv)
    if args.command == "download":
        pipeline.download()
    elif args.command == "build":
        pipeline.build()
    elif args.command == "models":
        pipeline.models()
    elif args.command == "report":
        pipeline.report()
    elif args.command == "test":
        pipeline.run_tests()
    elif args.command == "all":
        pipeline.download()
        pipeline.build()
        pipeline.models()
        pipeline.report()
        pipeline.run_tests()
    return 0


if __name__ == "__main__":
    sys.exit(main())

