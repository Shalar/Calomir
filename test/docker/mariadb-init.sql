-- Lets the test user create and drop the per-test databases named calomir_t_*.
GRANT ALL PRIVILEGES ON `calomir\_t\_%`.* TO 'calomir'@'%';
FLUSH PRIVILEGES;
