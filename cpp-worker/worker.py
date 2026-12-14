# Import pika to connect to RabbitMQ message queue
import pika
# Import time for adding delays
import time
# Import json for parsing string messages
import json
# Import os to read environment variables
import os
# Import subprocess to run the restricted sandbox process
import subprocess
import sys
import resource
import signal

# Get the connection URL for RabbitMQ from the environment, or use a default
RABBITMQ_URL = os.environ.get('RABBITMQ_URL')

# Function to connect to RabbitMQ and create the necessary queues
def connect_queue():
    while True:
        try:
            # Set up the connection parameters
            params = pika.URLParameters(RABBITMQ_URL)
            # Create a blocking connection to the RabbitMQ server
            connection = pika.BlockingConnection(params)
            # Open a communication channel
            channel = connection.channel()
            channel.confirm_delivery()
            # Ensure the 'cpp_jobs' queue exists where we will listen for work
            channel.queue_declare(queue='cpp_jobs_dead', durable=True)
            channel.queue_declare(queue='cpp_jobs', durable=True, arguments={'x-queue-type': 'quorum', 'x-delivery-limit': 5, 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': 'cpp_jobs_dead'})
            return connection, channel
        except pika.exceptions.AMQPConnectionError:
            print("RabbitMQ not ready, retrying in 5 seconds...")
            time.sleep(5)

# Function to compile and execute the user's C++ QuEST code with OS resource limits
def run_cpp_code(files, main_file, status_callback=None):
    try:
        if status_callback:
            status_callback("Provisioning Sandbox (C++)...")
        # Compile and execute with a clean environment, an unprivileged UID, and OS resource limits.
        cmd = [sys.executable, "sandbox_runner.py"]
        
        payload = json.dumps({"files": files, "mainFile": main_file})
        
        # Run the docker command, passing the user's files via standard input (stdin)
        def restrict_child():
            resource.setrlimit(resource.RLIMIT_AS, (768 * 1024 * 1024, 768 * 1024 * 1024))
            resource.setrlimit(resource.RLIMIT_CPU, (12, 12))
            resource.setrlimit(resource.RLIMIT_FSIZE, (16 * 1024 * 1024, 16 * 1024 * 1024))
            resource.setrlimit(resource.RLIMIT_NOFILE, (32, 32))
            resource.setrlimit(resource.RLIMIT_NPROC, (16, 16))
            if os.geteuid() == 0:
                os.setgid(65534)
                os.setuid(65534)
        clean_env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/tmp", "PYTHONIOENCODING": "utf-8", "LD_LIBRARY_PATH": "/QuEST/build/QuEST"}
        process = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                   env=clean_env, preexec_fn=restrict_child, close_fds=True, start_new_session=True)
        if status_callback:
            status_callback("Compiling & Executing QuEST Code...")
            
        stdout, stderr = process.communicate(input=payload, timeout=15)
        
        if process.returncode != 0:
            return {"error": "Compilation/Execution failed:\n" + stderr, "errorType": "compilation"}
            
        # Return success with the standard output from the C++ program
        return {"status": "success", "counts": stdout, "diagram": "QuEST C++ simulation completed."}
        
    except subprocess.TimeoutExpired:
        try:
            os.killpg(process.pid, signal.SIGKILL)
            process.communicate()
            # communicate() closes the child pipes after termination.
        except Exception:
            pass
        return {"error": "Execution timed out (15s limit exceeded).", "errorType": "timeout"}
    except Exception as e:
        return {"error": str(e), "errorType": "system"}

# Function that gets called automatically whenever a new message arrives in the queue
def callback(ch, method, properties, body):
    # Parse the incoming JSON message
    try:
        job = json.loads(body)
        if not isinstance(job, dict) or not isinstance(job.get('jobId'), str):
            raise ValueError('Malformed job payload')
    except (json.JSONDecodeError, ValueError):
        ch.basic_reject(delivery_tag=method.delivery_tag, requeue=False)
        return
    job_id = job.get('jobId')
    print(f"Received QuEST job {job_id}")
    
    # Extract files from the job
    code = job.get('code')
    files = job.get('files', {'main.cpp': code})
    main_file = job.get('mainFile', 'main.cpp')
    
    def status_callback(status_msg):
        ch.basic_publish(exchange='', routing_key='job_statuses', body=json.dumps({"jobId": job_id, "status": status_msg}), properties=pika.BasicProperties(delivery_mode=2))

    # Run the compilation and execution
    result = run_cpp_code(files, main_file, status_callback)
    
    # Prepare the response package to send back to the API Gateway 
    response = {
        "jobId": job_id,
        "result": result
    }
    
    # Ensure the 'job_results' queue exists
    ch.queue_declare(queue='job_results_dead', durable=True)
    ch.queue_declare(queue='job_results', durable=True, arguments={'x-queue-type': 'quorum', 'x-delivery-limit': 5, 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': 'job_results_dead'})
    ch.queue_declare(queue='job_statuses_dead', durable=True)
    ch.queue_declare(queue='job_statuses', durable=True, arguments={'x-queue-type': 'quorum', 'x-delivery-limit': 5, 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': 'job_statuses_dead'})
    # Publish the response package back to the API gateway
    ch.basic_publish(exchange='', routing_key='job_results', body=json.dumps(response), properties=pika.BasicProperties(delivery_mode=2))
    
    print(f"Job {job_id} completed and result sent back.")
    # Acknowledge the message so RabbitMQ removes it from the queue
    ch.basic_ack(delivery_tag=method.delivery_tag)

# Main entry point of the script
def main():
    connection, channel = connect_queue()
    print('C++ QuEST worker waiting for messages...')
    # Tell RabbitMQ to only send one message at a time to this worker
    channel.basic_qos(prefetch_count=1)
    # Set up the consumer: when a message arrives on 'cpp_jobs', call the 'callback' function
    channel.basic_consume(queue='cpp_jobs', on_message_callback=callback)
    # Start an infinite loop listening for messages
    channel.start_consuming()

if __name__ == '__main__':
    main()
